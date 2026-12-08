import type { H3Event } from "h3";
import { setResponseHeader, setResponseStatus } from "h3";

/** Respond with an error in the XRPC `{ error, message }` shape. */
export function xrpcError(event: H3Event, statusCode: number, error: string, message: string) {
  setResponseStatus(event, statusCode);
  setResponseHeader(event, "content-type", "application/json");
  return { error, message };
}
