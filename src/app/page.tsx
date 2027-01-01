import { Suspense } from "react";
import { connection } from "next/server";
import { ChatWorkspace } from "@/components/ChatWorkspace";
import { getAuthenticatedUser } from "@/lib/auth";
import { getPublicServerConfigInfo } from "@/lib/server-config";
import { getUserApiConfig, listUserConversations } from "@/lib/server-db";
import type { InitialBootstrapData } from "@/types/chat";

async function ChatWorkspaceLoader() {
  await connection();
  const serverConfig = getPublicServerConfigInfo();
  const user = await getAuthenticatedUser();

  let initialBootstrap: InitialBootstrapData;
  if (user) {
    const [conversations, apiConfig] = await Promise.all([
      listUserConversations(user.id),
      getUserApiConfig(user.id),
    ]);
    initialBootstrap = {
      serverConfig,
      user,
      conversations,
      apiConfig,
    };
  } else {
    initialBootstrap = {
      serverConfig,
      user: null,
      conversations: [],
      apiConfig: null,
    };
  }

  return <ChatWorkspace initialBootstrap={initialBootstrap} />;
}

function WorkspaceFallback() {
  return (
    <div className="flex h-dvh w-full items-center justify-center bg-[var(--surface-main)]">
      <div className="h-5 w-5 animate-spin rounded-full border-2 border-[var(--border-subtle)] border-t-[var(--ink-secondary)]" />
    </div>
  );
}

export default function HomePage() {
  return (
    <Suspense fallback={<WorkspaceFallback />}>
      <ChatWorkspaceLoader />
    </Suspense>
  );
}
