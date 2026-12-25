import { Injectable } from "@nestjs/common";

const placeholder: RegExp = /\{\{\s*([A-Za-z][A-Za-z0-9_]*)\s*\}\}/g;
const htmlEntities: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

@Injectable()
export class TemplateRendererService {
  /** Interpolates string values with HTML attribute/text escaping. */
  renderHtml(template: string, values: Readonly<Record<string, string>>): string {
    return this.render(template, values, true);
  }

  /** Interpolates string values into a plain-text template. */
  renderText(template: string, values: Readonly<Record<string, string>>): string {
    return this.render(template, values, false);
  }

  private render(template: string, values: Readonly<Record<string, string>>, escape: boolean): string {
    if (/\{\{|\}\}/.test(template.replace(placeholder, ""))) {
      throw new Error("Malformed template placeholder.");
    }
    return template.replace(placeholder, (_match: string, key: string): string => {
      if (Object.hasOwn(values, key) === false || typeof values[key] !== "string") {
        throw new Error("Missing template value.");
      }
      const value: string = values[key];
      return escape ? value.replace(/[&<>"']/g, (character) => htmlEntities[character]) : value;
    });
  }
}
