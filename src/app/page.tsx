import { PhoneClipClient } from "@/components/PhoneClipClient";
import { isSessionAuthenticated } from "@/lib/session";

export const dynamic = "force-dynamic";

export default function HomePage() {
  const authed = isSessionAuthenticated();
  return <PhoneClipClient initialAuthenticated={authed} />;
}
