import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { useAuth } from "@/lib/auth";
import { VoiceAssistantView } from "@/components/voice/VoiceAssistantView";

export const Route = createFileRoute("/live")({
  head: () => ({
    meta: [
      { title: "Mr. Cisco Live Agent" },
      { name: "theme-color", content: "#06050B" },
      { name: "apple-mobile-web-app-title", content: "Cisco Live" },
    ],
  }),
  component: LiveSubAppPage,
});

function LiveSubAppPage() {
  const { session, loading } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (!loading && !session) {
      navigate({ to: "/auth" });
    }
  }, [loading, session, navigate]);

  if (loading || !session) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#06050B] text-slate-400 text-sm">
        Connecting to Mr. Cisco…
      </div>
    );
  }

  return <VoiceAssistantView standalone />;
}
