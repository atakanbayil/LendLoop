// Server wrapper only: the client layout renders children after auth loads, so Next's dev instant-navigation check can't see this segment.
import { RequestsClient } from "./RequestsClient";

export const instant = false;

export default function Page() {
  return <RequestsClient />;
}
