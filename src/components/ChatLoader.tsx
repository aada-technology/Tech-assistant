"use client";

import dynamic from "next/dynamic";

// Chats are stored in the browser (localStorage), so the chat UI renders only on the client.
const ChatApp = dynamic(() => import("./ChatApp"), {
  ssr: false,
  loading: () => <div className="h-full" />,
});

export default function ChatLoader(props: { user: { name: string; login: string }; orgName: string }) {
  return <ChatApp {...props} />;
}
