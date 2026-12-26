import { BadRequestException, UnsupportedMediaTypeException, type NestApplicationOptions } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import type { NextFunction, Request, Response } from "express";
import { IncomingMessage } from "node:http";
import { findAuthEndpointPolicy } from "../auth/auth-endpoint.js";
import { RequestExceptionFilter } from "./request-exception.filter.js";

export const LOCAL_LISTENER_HOST: string = "127.0.0.1";
export const FRONTEND_ORIGIN: string = "http://localhost:3000";
export const httpApplicationOptions: NestApplicationOptions = { bodyParser: false };

/** Identifies auth operations that accept no payload or an empty JSON object. */
function isEmptyBodyRequest(request: IncomingMessage): boolean {
  const path: string = (request.url ?? "").split("?")[0];
  return request.method === "POST" && findAuthEndpointPolicy(path)?.requestBody === "empty";
}

export function configureHttpApplication(app: NestExpressApplication): void {
  app.set("trust proxy", false);
  app.useGlobalFilters(new RequestExceptionFilter());

  app.use(["/auth", "/profile", "/tenants"], (_request: Request, response: Response, next: NextFunction): void => {
    response.setHeader("Cache-Control", "no-store");
    next();
  });

  // CORS preflight can finish here; all state-changing requests still reach CSRF.
  app.enableCors({
    origin: (origin: string | undefined, callback: (error: Error | null, allowed: boolean) => void): void => {
      callback(null, origin === FRONTEND_ORIGIN);
    },
    credentials: true,
    exposedHeaders: ["Retry-After"],
    methods: ["GET", "HEAD", "POST", "PATCH", "OPTIONS"],
  });
  app.enableCsrfProtection({ trustedOrigins: [FRONTEND_ORIGIN] });

  // Main middle-ware
  app.use((request: Request, _response: Response, next: NextFunction): void => {
    const requestPath: string = request.path.toLowerCase();
    if (
      !["/auth", "/profile", "/tenants"].some(
        (prefix) => requestPath === prefix || requestPath.startsWith(prefix + "/"),
      )
    ) {
      next(); // Other API namespaces retain their own transport contracts.
      return;
    }

    if (["GET", "HEAD", "OPTIONS"].includes(request.method)) {
      next();
      return;
    }

    const mediaType: string | undefined = request.headers["content-type"]?.split(";")[0]?.trim().toLowerCase();
    const encoding: string = (request.headers["content-encoding"] ?? "identity").trim().toLowerCase();

    const emptyBodyCandidates: boolean = isEmptyBodyRequest(request) && request.headers["content-type"] === undefined;

    if (encoding !== "identity" || (mediaType !== "application/json" && emptyBodyCandidates === false)) {
      next(new UnsupportedMediaTypeException());
      return;
    }

    next();
  });

  // Read untyped logout payloads so nonempty bodies cannot bypass validation.
  app.useBodyParser("raw", {
    type: (request: IncomingMessage): boolean =>
      isEmptyBodyRequest(request) && request.headers["content-type"] === undefined,
    limit: 16_384,
    inflate: false,
  });

  app.useBodyParser("json", { type: "application/json", limit: 16_384, inflate: false, strict: true });

  // Logout-request middleware
  app.use((request: Request, _response: Response, next: NextFunction): void => {
    if (isEmptyBodyRequest(request) === false) {
      next();
      return;
    }

    const body: unknown = request.body;
    if (Buffer.isBuffer(body)) {
      if (body.length !== 0) {
        next(new UnsupportedMediaTypeException());
      } else {
        next();
      }
      return;
    }
    if (body === undefined) {
      next();
      return;
    }
    if (body === null || typeof body !== "object" || Array.isArray(body) || Reflect.ownKeys(body).length !== 0) {
      next(new BadRequestException());
      return;
    }

    next();
  });
}
