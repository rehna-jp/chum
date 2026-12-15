import type { Metadata } from "next";
import { PROJECT_NAME } from "@chum/core";
import { PlayArena } from "@/components/room/PlayArena";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Play Arena",
  description: `Multiplayer paper-trading battle royale in ${PROJECT_NAME}.`,
};

interface PlayPageProps {
  searchParams: Promise<{ scenario?: string; room?: string }>;
}

export default async function PlayPage({ searchParams }: PlayPageProps) {
  const params = await searchParams;
  const defaultWsUrl = process.env["NEXT_PUBLIC_WS_URL"] ?? "ws://127.0.0.1:8787";

  return (
    <PlayArena
      defaultWsUrl={defaultWsUrl}
      initialScenarioId={params.scenario}
      initialRoomId={params.room}
    />
  );
}
