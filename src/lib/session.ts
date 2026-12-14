import { cookies } from "next/headers";
import { SESSION_COOKIE_NAME, verifySessionToken } from "./security";

export function isSessionAuthenticated(): boolean {
  const cookieStore = cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  return verifySessionToken(token);
}
