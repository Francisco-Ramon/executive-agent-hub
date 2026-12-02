import { createFileRoute } from "@tanstack/react-router";
import { VoiceAssistantView } from "@/components/voice/VoiceAssistantView";

export const Route = createFileRoute("/_app/voice")({
  component: () => <VoiceAssistantView />,
});
