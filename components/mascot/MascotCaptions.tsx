"use client";

import { useEffect, useRef } from "react";
import type { Message } from "@/lib/mascot-bridge/useMascotStore";
import { motion, AnimatePresence } from "framer-motion";

interface MascotCaptionsProps {
  history?: Message[];
  isBusy?: boolean;
  userTranscript?: string;
  mascotReply: string;
}

export default function MascotCaptions({
  history,
  isBusy,
  userTranscript,
  mascotReply,
}: MascotCaptionsProps) {
  const log = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const body = log.current?.parentElement;
    if (!body) return;
    if ((history?.length ?? 0) > 1 || isBusy) {
      body.scrollTop = body.scrollHeight;
    } else {
      body.scrollTop = 0;
    }
  }, [history, isBusy, mascotReply]);
  if (history?.length)
    return (
      <div role="log" ref={log} className="space-y-2 w-full">
        {history.map((m) => (
          <div
            key={m.id + m.role}
            className={m.role === "user" ? "flex justify-end" : "flex justify-start"}
          >
            <div
              className={`max-w-[94%] break-words rounded-2xl border px-3 py-2 text-xs leading-snug ${
                m.role === "user"
                  ? "rounded-tr-sm bg-warm-100 border-warm-200 text-warm-700"
                  : "rounded-tl-sm bg-primary/8 border-primary/15 font-semibold text-warm-900"
              }`}
            >
              <p className="whitespace-pre-line">{m.text}</p>
              {m.recommendations?.map((label) => (
                <p key={label}>{label}</p>
              ))}
              {m.summary?.map((i) => (
                <p key={i.cartItemId} className="mt-1">
                  {i.quantity} × {i.name} {i.variantName}{" "}
                  {i.addOns.map((a) => "+ " + a.quantity + " × " + a.name).join(" ")} · ₹{i.totalPrice}
                </p>
              ))}
              {m.orderNumber && (
                <a
                  className="underline block"
                  href={`/order-confirmed?order=${encodeURIComponent(m.orderNumber)}`}
                >
                  Track order
                </a>
              )}
              <time className="block text-[10px] text-warm-500 mt-1">
                {new Date(m.time).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
              </time>
            </div>
          </div>
        ))}
        {isBusy ? (
          <p role="status" className="text-xs text-warm-600">
            Processing…
          </p>
        ) : (
          mascotReply && history.at(-1)?.text !== mascotReply && <p className="text-xs">{mascotReply}</p>
        )}
      </div>
    );
  return (
    <div className="space-y-2 w-full">
      <AnimatePresence mode="popLayout">
        {userTranscript && (
          <motion.div
            key={`u-${userTranscript}`}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            className="flex justify-end"
          >
            <p className="max-w-[88%] rounded-2xl rounded-tr-sm bg-warm-100 border border-warm-200 px-3 py-1.5 text-xs font-medium text-warm-700 leading-snug">
              {userTranscript}
            </p>
          </motion.div>
        )}

        <motion.div
          key={`m-${mascotReply}`}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0 }}
          className="flex justify-start"
        >
          <p className="max-w-[94%] rounded-2xl rounded-tl-sm bg-primary/8 border border-primary/15 px-3.5 py-2 text-sm font-semibold text-warm-900 leading-snug">
            {mascotReply}
          </p>
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
