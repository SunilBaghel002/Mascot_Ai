"use client";

import { useEffect, useRef } from "react";
import { ShieldAlert } from "lucide-react";
import { isChatHistoryEnabled } from "@/lib/mascot/uiConfig";
import type { MascotInputSource, MascotToolCall } from "@/types/mascot";

export interface MascotChatMessageItem {
  id: string;
  role: "user" | "assistant";
  text: string;
  timestamp: string;
  inputSource?: MascotInputSource;
  actionPills?: string[];
  guardrailNotice?: string;
}

interface MascotChatHistoryProps {
  messages: MascotChatMessageItem[];
  onResetChat: () => void;
  /** Optional override when embedding inside a page layout rather than fixed beside MascotOverlay */
  className?: string;
  defaultOpen?: boolean;
  /** Renders seamlessly inside MascotOverlay body (not as a separate floating card) */
  embedded?: boolean;
}

/**
 * Masks any 10-digit Indian phone numbers before storing/rendering chat bubbles.
 */
export function maskPhoneNumbersInText(text: string): string {
  return text
    .replace(/(?:\+?91[\s-]?)?([6-9]\d)\d{6}(\d{2})\b/g, "$1******$2")
    .replace(/\b([6-9]\d)\d{6}(\d{2})\b/g, "$1******$2");
}

/**
 * Derives concise, human-readable action pills from validated toolCalls.
 */
export function formatToolCallsAsActionPills(
  toolCalls: MascotToolCall[],
  oldItemName?: string
): string[] {
  const pills: string[] = [];
  for (const tc of toolCalls) {
    switch (tc.name) {
      case "addToCart": {
        const addOnSum = (tc.args.addOns ?? []).reduce(
          (s, a) => s + a.price * Math.max(1, a.quantity || 1),
          0
        );
        const total = (tc.args.authoritativeUnitPrice + addOnSum) * tc.args.quantity;
        pills.push(`✓ Added ${tc.args.quantity}× ${tc.args.itemName} (₹${total})`);
        break;
      }
      case "replaceCartItem": {
        const fromLabel = oldItemName ?? "previous item";
        const toLabel = tc.args.newItemName ?? "new item";
        pills.push(`↺ Replaced ${fromLabel} → ${toLabel}`);
        break;
      }
      case "removeFromCart":
        pills.push(`✕ Removed item`);
        break;
      case "modifyCartItemAddOns": {
        const removed = tc.args.operations.filter((o) => o.action === "remove");
        const added = tc.args.operations.filter((o) => o.action === "add");
        if (removed.length > 0) {
          const names = removed.map((o) => o.name ?? "add-on").join(", ");
          const amt = removed.reduce((s, o) => s + (o.price ?? 0) * Math.max(1, o.quantity ?? 1), 0);
          pills.push(`✏️ Removed ${names}${amt > 0 ? ` (-₹${amt})` : ""}`);
        }
        if (added.length > 0) {
          const names = added.map((o) => o.name ?? "add-on").join(", ");
          const amt = added.reduce((s, o) => s + (o.price ?? 0) * Math.max(1, o.quantity ?? 1), 0);
          pills.push(`✏️ Added ${names}${amt > 0 ? ` (+₹${amt})` : ""}`);
        }
        break;
      }
      case "filterMenu":
        pills.push(`🔍 Filtered ${tc.args.categoryName ?? tc.args.searchQuery ?? "menu"}`);
        break;
      case "setOrderType":
        pills.push(`📦 Mode: ${tc.args.orderType}`);
        break;
      case "submitOrderToPOS":
        pills.push(`✅ Order submitted`);
        break;
      default:
        break;
    }
  }
  return pills;
}

/**
 * Single-flag toggleable Chat History Panel (Problem 7 / BUG-002).
 * When NEXT_PUBLIC_MASCOT_SHOW_CHAT_HISTORY="false", renders ZERO DOM —
 * leaving only the clean speaking side mascot, live subtitle, cards, and chips.
 */
export default function MascotChatHistory({
  messages,
  className,
  embedded = false,
}: MascotChatHistoryProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!scrollRef.current) return;
    scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [messages]);

  // Single master launch switch: completely removes chat DOM when disabled!
  if (!isChatHistoryEnabled() || messages.length === 0) {
    return null;
  }

  // Embedded inside Pizzo Bot: clean, borderless normal conversation bubbles (no card box, no header)
  if (embedded) {
    return (
      <div
        ref={scrollRef}
        aria-label="Conversation"
        data-testid="mascot-chat-history"
        className={className ?? "w-full space-y-2.5 px-0.5"}
      >
        {messages.map((m) => (
          <div
            key={m.id}
            className={`flex flex-col gap-1 ${
              m.role === "user" ? "items-end" : "items-start"
            }`}
          >
            <div
              className={`max-w-[86%] rounded-2xl px-3.5 py-2 text-[13px] leading-snug ${
                m.role === "user"
                  ? "bg-primary text-white rounded-br-sm shadow-xs"
                  : "bg-warm-100/90 text-warm-900 rounded-bl-sm"
              }`}
            >
              <span>{maskPhoneNumbersInText(m.text)}</span>
            </div>

            {m.actionPills && m.actionPills.length > 0 && (
              <div className="flex flex-wrap gap-1 max-w-[90%]">
                {m.actionPills.map((pill, i) => (
                  <span
                    key={`${m.id}-p-${i}`}
                    className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#f0fdf4] border border-[#86efac] text-[#15803d]"
                  >
                    {pill}
                  </span>
                ))}
              </div>
            )}

            {m.guardrailNotice && (
              <div className="inline-flex items-center gap-1 text-[10px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2 py-0.5 max-w-[90%]">
                <ShieldAlert className="w-3 h-3 shrink-0" />
                <span>{m.guardrailNotice}</span>
              </div>
            )}
          </div>
        ))}
      </div>
    );
  }

  return (
    <section
      aria-label="Voice chat history"
      data-testid="mascot-chat-history"
      className={
        className ??
        "fixed z-[45] left-3 bottom-[47vh] md:bottom-6 md:left-6 w-[calc(100vw-24px)] md:w-[340px] pointer-events-auto"
      }
    >
      <div
        ref={scrollRef}
        className="max-h-[260px] overflow-y-auto space-y-2.5 bg-white/95 backdrop-blur-md border border-warm-200 rounded-2xl shadow-lg p-3"
      >
        {messages.map((m) => (
          <div
            key={m.id}
            className={`flex flex-col gap-1 ${
              m.role === "user" ? "items-end" : "items-start"
            }`}
          >
            <div
              className={`max-w-[88%] rounded-2xl px-3 py-1.5 text-xs leading-relaxed ${
                m.role === "user"
                  ? "bg-primary text-white rounded-br-sm"
                  : "bg-warm-100 text-warm-900 rounded-bl-sm"
              }`}
            >
              <span>{maskPhoneNumbersInText(m.text)}</span>
            </div>
            {m.actionPills && m.actionPills.length > 0 && (
              <div className="flex flex-wrap gap-1 max-w-[92%]">
                {m.actionPills.map((pill, i) => (
                  <span
                    key={`${m.id}-p-${i}`}
                    className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#f0fdf4] border border-[#86efac] text-[#15803d]"
                  >
                    {pill}
                  </span>
                ))}
              </div>
            )}
            <span className="text-[9px] text-warm-400 px-1">{m.timestamp}</span>
          </div>
        ))}
      </div>
    </section>
  );
}
