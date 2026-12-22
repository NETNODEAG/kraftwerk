import { createContext } from "react";

/**
 * Where in the thing you are while you write to the chat beside it ("slide 3"): shown in the composer, and said
 * to the agent ahead of the message, so "make this shorter" has a "this". Nothing outside such a page.
 */
export const ChatNote = createContext<{ label: string; text: string } | null>(null);
