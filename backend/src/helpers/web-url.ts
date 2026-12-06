const LOCAL_URL_HOSTNAMES = ["localhost", "127.0.0.1", "[::1]"];

/** Parses an absolute HTTPS URL, with HTTP allowed only for explicit loopback hosts. */
export function parseSafeWebUrl(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Invalid web URL configuration.");
  }

  const localHttp: boolean = url.protocol === "http:" && LOCAL_URL_HOSTNAMES.includes(url.hostname);
  if ((url.protocol !== "https:" && localHttp === false) || url.username !== "" || url.password !== "") {
    throw new Error("Web URLs require HTTPS or loopback HTTP, without embedded credentials.");
  }
  return url;
}
