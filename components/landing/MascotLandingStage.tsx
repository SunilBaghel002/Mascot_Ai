"use client";

import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { MessageSquareText, Mic, Star } from "lucide-react";
import type { MascotLanguage } from "@/store/entry";
import { getFallbackImage, isValidImageUrl } from "@/lib/utils/menuHelper";
import MascotStage from "@/components/mascot/MascotStage";
import VegBadge from "@/components/menu/VegBadge";
import { LANDING_COPY } from "./copy";

export interface FeaturedMenuPreview {
  id: string;
  name: string;
  queryName?: string;
  price: number;
  imageUrl?: string | null;
  isVeg?: boolean;
  category?: { name: string };
}

function MiniDishThumb({ item }: { item: FeaturedMenuPreview }) {
  const initialSrc = isValidImageUrl(item.imageUrl)
    ? item.imageUrl!
    : getFallbackImage(item.name, item.category?.name);
  const [src, setSrc] = useState(initialSrc);

  return (
    <div className="relative w-11 h-11 rounded-xl overflow-hidden bg-warm-100 shrink-0">
      <Image
        src={src}
        alt={item.name}
        fill
        sizes="44px"
        onError={() => setSrc(getFallbackImage(item.name, item.category?.name))}
        className="object-cover group-hover:scale-110 transition-transform duration-300"
      />
    </div>
  );
}

interface MascotLandingStageProps {
  language?: MascotLanguage;
  featuredItems?: FeaturedMenuPreview[];
  onPreferBrowse?: () => void;
}

export default function MascotLandingStage({
  language = "en",
  featuredItems = [],
}: MascotLandingStageProps) {
  const router = useRouter();
  const prefersReducedMotion = useReducedMotion();
  const copy = LANDING_COPY[language];
  const popularPicks = featuredItems.slice(0, 3);

  const openVoiceOrder = (params?: { mode?: "voice" | "text"; prompt?: string }) => {
    const qs = new URLSearchParams();
    if (params?.mode) qs.set("mode", params.mode);
    if (params?.prompt) qs.set("prompt", params.prompt);
    const suffix = qs.toString();
    router.push(suffix ? `/voice-order?${suffix}` : "/voice-order");
  };

  return (
    <section className="relative w-full min-h-[min(calc(100dvh-var(--header-height)),840px)] flex flex-col justify-center overflow-hidden bg-warm-900 border-b-4 border-primary">
      {/* Signature dark wood-fired pizza backdrop */}
      <div className="absolute inset-0 z-0 pointer-events-none">
        <Image
          src="https://images.unsplash.com/photo-1513104890138-7c749659a591?auto=format&fit=crop&q=80&w=2000&h=1200"
          alt="Fresh wood-fired pizza backdrop"
          fill
          priority
          sizes="100vw"
          className="object-cover opacity-50 mix-blend-overlay"
        />
        <div className="absolute inset-0 bg-gradient-to-r from-black/92 via-black/78 to-black/55" />
        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-black/45" />
      </div>

      <div className="relative z-10 max-w-7xl w-full mx-auto px-4 md:px-6 lg:px-8 flex-1 flex flex-col lg:grid lg:grid-cols-12 items-center min-h-0 py-4 sm:py-6 lg:py-8 lg:gap-10">
        {/* Left: Instant GPU Bunny Hero Mascot */}
        <div className="order-2 lg:order-1 lg:col-span-5 w-full flex flex-col items-center justify-center shrink-0 my-1 lg:my-0">
          <div
            role="button"
            tabIndex={0}
            onClick={() => openVoiceOrder({ mode: "voice" })}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                openVoiceOrder({ mode: "voice" });
              }
            }}
            aria-label="Open full-screen voice ordering with Hello Pizza AI host"
            className="relative w-full max-w-[250px] sm:max-w-[290px] lg:max-w-[390px] h-[clamp(245px,42dvh,390px)] lg:h-[min(68vh,560px)] flex items-center justify-center cursor-pointer group focus:outline-none"
          >
            <div
              aria-hidden="true"
              className="absolute inset-x-4 bottom-8 top-6 rounded-full blur-3xl pointer-events-none"
              style={{
                background:
                  "radial-gradient(circle at center, rgba(227,24,55,0.22) 0%, rgba(249,115,22,0.08) 42%, transparent 72%)",
              }}
            />
            <div
              aria-hidden="true"
              className="absolute bottom-[3.5%] left-1/2 -translate-x-1/2 w-[56%] h-4 rounded-full blur-md pointer-events-none"
              style={{
                background:
                  "radial-gradient(ellipse at center, rgba(0,0,0,0.68) 0%, rgba(0,0,0,0) 72%)",
              }}
            />
            <MascotStage
              mood="greeting"
              mouthOpen={0}
              isMicActive={false}
              className="!w-full !h-full transition-transform duration-300 group-hover:scale-[1.02]"
            />
          </div>
        </div>

        {/* Right: Hero Copy, CTAs & Curated Popular Picks */}
        <div className="order-1 lg:order-2 lg:col-span-7 w-full max-w-[400px] lg:max-w-[620px] mx-auto lg:mx-0 flex flex-col items-center lg:items-start text-center lg:text-left">
          <div className="w-full flex items-center justify-center lg:justify-start mb-3 lg:mb-5">
            <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white/10 backdrop-blur-md border border-white/20 shadow-[0_8px_32px_rgba(0,0,0,0.3)] text-xs font-medium text-white">
              <Star className="w-3.5 h-3.5 text-amber-400 fill-amber-400" />
              <span>{copy.statusBadge}</span>
            </div>
          </div>

          <h1 className="text-[26px] sm:text-3xl lg:text-5xl xl:text-[56px] font-bold tracking-tight text-white leading-[1.12] lg:leading-[1.06]">
            Hey there! Welcome to{" "}
            <span className="text-transparent bg-clip-text bg-gradient-to-r from-primary to-accent-orange">
              Hello Pizza Cafe!
            </span>
          </h1>
          <p className="mt-2.5 lg:mt-4 text-[13.5px] sm:text-sm lg:text-lg text-white/80 font-light leading-relaxed max-w-[520px]">
            <span className="lg:hidden">{copy.welcomeSubtitleMobile}</span>
            <span className="hidden lg:inline">{copy.welcomeSubtitleDesktop}</span>
          </p>

          {/* Desktop CTAs */}
          <div className="hidden lg:flex mt-7 flex-wrap items-center gap-3.5">
            <motion.button
              type="button"
              whileHover={prefersReducedMotion ? undefined : { scale: 1.02, y: -1 }}
              whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
              onClick={() => openVoiceOrder({ mode: "voice" })}
              className="relative overflow-hidden group h-13 px-8 rounded-full bg-primary text-white text-sm font-bold shadow-[0_0_40px_-10px_rgba(227,24,55,0.85)] hover:shadow-[0_0_60px_-15px_rgba(227,24,55,1)] flex items-center gap-2 transition-all duration-300 cursor-pointer"
            >
              <span className="relative z-10 flex items-center gap-2">
                <Mic className="w-4 h-4" />
                <span>{copy.startVoiceDesktop}</span>
              </span>
              <div className="absolute inset-0 bg-gradient-to-r from-transparent via-white/25 to-transparent -translate-x-full group-hover:translate-x-full transition-transform duration-700 ease-in-out" />
            </motion.button>

            <Link
              href="/menu"
              className="h-13 px-7 rounded-full bg-white/10 hover:bg-white/20 backdrop-blur-md border border-white/20 text-white text-sm font-bold shadow-[0_8px_32px_rgba(0,0,0,0.3)] inline-flex items-center justify-center transition-colors cursor-pointer"
            >
              {copy.preferToBrowse}
            </Link>

            <button
              type="button"
              onClick={() => openVoiceOrder({ mode: "text" })}
              aria-label="Chat with AI host using keyboard"
              title="Type instead of speaking"
              className="w-13 h-13 rounded-full bg-white/10 hover:bg-white/20 backdrop-blur-md border border-white/20 text-white flex items-center justify-center shadow-[0_8px_32px_rgba(0,0,0,0.3)] transition-colors cursor-pointer"
            >
              <MessageSquareText className="w-4 h-4" />
            </button>
          </div>

          {/* Desktop Try Saying Chips */}
          <div className="hidden lg:flex mt-5 flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-white/60 mr-0.5">
              {copy.trySayingLabel}
            </span>
            {copy.samplePrompts.map((prompt) => (
              <button
                key={prompt.id}
                type="button"
                onClick={() => openVoiceOrder({ mode: "text", prompt: prompt.value })}
                className="px-3.5 py-1.5 rounded-full bg-white/10 hover:bg-white/20 backdrop-blur-sm border border-white/15 hover:border-primary/60 text-xs font-semibold text-white/90 transition-all cursor-pointer"
              >
                {prompt.label}
              </button>
            ))}
          </div>

          {/* 3 Curated Popular Picks */}
          {popularPicks.length > 0 && (
            <div className="hidden lg:block w-full mt-7 pt-5 border-t border-white/15">
              <div className="flex items-center justify-between mb-3">
                <span className="text-[11px] font-bold uppercase tracking-wider text-white/60">
                  {copy.popularLabel}
                </span>
                <Link
                  href="/menu"
                  className="text-xs font-semibold text-accent-orange hover:text-white transition-colors"
                >
                  {copy.browseMenu} →
                </Link>
              </div>
              <div className="grid grid-cols-3 gap-3">
                {popularPicks.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() =>
                      openVoiceOrder({
                        mode: "text",
                        prompt: `Tell me about ${item.queryName || item.name}`,
                      })
                    }
                    className="group flex items-center gap-2.5 p-2.5 rounded-2xl bg-white/10 hover:bg-white/18 backdrop-blur-md border border-white/15 hover:border-primary/50 transition-all text-left cursor-pointer min-w-0"
                  >
                    <MiniDishThumb item={item} />
                    <div className="min-w-0 flex-1">
                      <p className="text-[11.5px] font-bold text-white leading-tight line-clamp-2 group-hover:text-accent-orange transition-colors">
                        {item.name}
                      </p>
                      <div className="flex items-center gap-1.5 mt-0.5">
                        <VegBadge isVeg={item.isVeg ?? true} size="sm" />
                        <span className="text-[11px] font-bold text-white/80">
                          ₹{Math.round(item.price)}
                        </span>
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Mobile Bottom CTA Cluster */}
        <div className="order-3 w-full lg:hidden flex flex-col items-center gap-3 pb-3 pt-1">
          <div className="flex items-center gap-3">
            <div className="relative flex items-center justify-center">
              <span
                aria-hidden="true"
                className={`w-[74px] h-[74px] rounded-full bg-primary/80 absolute pointer-events-none ${
                  prefersReducedMotion ? "opacity-25" : "animate-ping opacity-25"
                }`}
              />
              <motion.button
                type="button"
                whileTap={prefersReducedMotion ? undefined : { scale: 0.95 }}
                onClick={() => openVoiceOrder({ mode: "voice" })}
                className="relative z-10 h-13 px-8 rounded-full bg-primary hover:bg-[#cc1530] text-white text-[15px] font-bold shadow-[0_0_32px_-8px_rgba(227,24,55,0.9)] flex items-center justify-center gap-2 cursor-pointer"
              >
                <Mic className="w-4 h-4" />
                <span>{copy.tapToSpeakMobile}</span>
              </motion.button>
            </div>

            <button
              type="button"
              onClick={() => openVoiceOrder({ mode: "text" })}
              aria-label="Chat with AI host using keyboard"
              className="w-12 h-12 rounded-full bg-white/15 backdrop-blur-md border border-white/25 text-white hover:bg-white/25 flex items-center justify-center cursor-pointer shrink-0"
            >
              <MessageSquareText className="w-4 h-4" />
            </button>
          </div>

          <Link
            href="/menu"
            className="inline-flex items-center gap-1 text-sm font-semibold text-white/85 hover:text-white underline underline-offset-4 transition-colors"
          >
            <span>{copy.preferToBrowse}</span>
          </Link>
        </div>
      </div>
    </section>
  );
}
