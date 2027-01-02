"use client";

import { motion, AnimatePresence } from "framer-motion";

interface MascotCaptionsProps {
  userTranscript?: string;
  mascotReply: string;
}

export default function MascotCaptions({
  userTranscript,
  mascotReply,
}: MascotCaptionsProps) {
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
          <p className="max-w-[94%] rounded-2xl rounded-tl-sm bg-primary/8 border border-primary/15 px-3 py-2 text-xs font-semibold text-warm-900 leading-snug whitespace-pre-line">
            {mascotReply}
          </p>
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
