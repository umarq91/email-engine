import { Link2 } from "lucide-react";
import { Button } from "@/components/ui/button";

export function AccountConnectButton() {
  return <Button asChild size="sm" variant="outline">
    <a href="/api/linkedin/connect"><Link2 /> Link LinkedIn identity</a>
  </Button>;
}
