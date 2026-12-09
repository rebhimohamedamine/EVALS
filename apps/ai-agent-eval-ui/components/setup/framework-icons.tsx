"use client";

import type { SetupFramework, SetupLanguage } from "@/lib/setup/catalog";
import { cn } from "@/lib/utils";

type IconProps = { className?: string };

function TsIcon({ className }: IconProps) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden>
      <rect width="32" height="32" rx="6" fill="#3178C6" />
      <path
        fill="#fff"
        d="M18.4 15.2h-2.1v8.6h-2.4v-8.6H11.8V13h6.6v2.2Zm1.3 6.6c.3.6.9 1.1 1.9 1.1.8 0 1.3-.4 1.3-1 0-.6-.4-.9-1.4-1.2l-1-.3c-1.6-.4-2.7-1.3-2.7-2.9 0-1.7 1.4-2.9 3.4-2.9 1.6 0 2.7.5 3.4 1.9l-1.9 1.1c-.3-.6-.8-.9-1.5-.9-.7 0-1.1.4-1.1.9 0 .6.4.8 1.4 1.1l1 .3c1.9.5 2.9 1.3 2.9 3 0 1.8-1.4 3-3.6 3-1.8 0-3.1-.7-3.8-2.1l1.7-1.1Z"
      />
    </svg>
  );
}

function PythonIcon({ className }: IconProps) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden>
      <path
        fill="#3776AB"
        d="M15.9 3c-5.3 0-5 2.3-5 2.3l.01 2.4h5.1v.7H8.4S5 8.1 5 13.9c0 5.8 3.2 5.6 3.2 5.6h1.9v-2.7s-.1-3.2 3.1-3.2h5.4s3 .05 3-2.9V5.9S22.1 3 15.9 3Zm-2.8 1.7a1 1 0 1 1 0 2 1 1 0 0 1 0-2Z"
      />
      <path
        fill="#FFD43B"
        d="M16.1 29c5.3 0 5-2.3 5-2.3l-.01-2.4h-5.1v-.7h7.51S29 23.9 29 18.1c0-5.8-3.2-5.6-3.2-5.6h-1.9v2.7s.1 3.2-3.1 3.2h-5.4s-3-.05-3 2.9v5.4S9.9 29 16.1 29Zm2.8-1.7a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z"
      />
    </svg>
  );
}

function SdkIcon({ className }: IconProps) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden>
      <rect width="32" height="32" rx="7" fill="#1F7A72" />
      <path
        fill="#fff"
        d="M9 11.5 16 8l7 3.5v9L16 24l-7-3.5v-9Zm2 .9v6.7l5 2.5 5-2.5v-6.7l-5-2.5-5 2.5Z"
      />
    </svg>
  );
}

function OpenAiIcon({ className }: IconProps) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src="/providers/openai.svg" alt="" className={cn("rounded-md", className)} />
  );
}

function LangChainIcon({ className }: IconProps) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden>
      <rect width="32" height="32" rx="7" fill="#1C3C3C" />
      <path
        fill="#2B9A66"
        d="M10 14.2c0-2.4 1.7-4.2 4.1-4.2 1.5 0 2.7.7 3.4 1.8.5-.4 1.2-.7 2-.7 1.9 0 3.3 1.4 3.3 3.3 0 .3 0 .6-.1.9 1.3.5 2.2 1.7 2.2 3.1 0 1.9-1.5 3.4-3.4 3.4H12.4C10.5 21.8 9 20.2 9 18.2c0-1.5.8-2.8 2-3.4-.6-.2-1-.6-1-1.6Zm3.2-1.4c-.8 0-1.4.7-1.4 1.5s.6 1.5 1.4 1.5h5.5c.4-.5.6-1 .6-1.6 0-.8-.6-1.4-1.4-1.4-.4 0-.8.2-1 .5l-.5.8-.5-.8c-.3-.3-.7-.5-1.1-.5h-1.6Z"
      />
    </svg>
  );
}

function OtelIcon({ className }: IconProps) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden>
      <rect width="32" height="32" rx="7" fill="#425CC7" />
      <path
        fill="#fff"
        d="M16 7.5a8.5 8.5 0 1 1 0 17 8.5 8.5 0 0 1 0-17Zm0 2.2a6.3 6.3 0 1 0 0 12.6 6.3 6.3 0 0 0 0-12.6Zm0 2.4a3.9 3.9 0 1 1 0 7.8 3.9 3.9 0 0 1 0-7.8Z"
      />
    </svg>
  );
}

function OpenAiAgentsIcon({ className }: IconProps) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden>
      <rect width="32" height="32" rx="7" fill="#101827" />
      <g fill="none" stroke="#fff" strokeWidth="1.8">
        <path d="M16 8.5a5.2 5.2 0 0 1 4.7 3 5.2 5.2 0 0 1 3.6 8.2 5.2 5.2 0 0 1-5.6 7 5.2 5.2 0 0 1-8.5-2.3 5.2 5.2 0 0 1-2.6-8.8A5.2 5.2 0 0 1 16 8.5Z" />
        <path d="m12.2 13.2 7.8 4.5v5.8M19.8 13.2l-7.8 4.5v5.8" />
      </g>
      <circle cx="23.5" cy="9.5" r="3.4" fill="#534AB7" />
      <path d="M22.3 9.5h2.4M23.5 8.3v2.4" stroke="#fff" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

const FRAMEWORK_ICONS: Record<SetupFramework, (props: IconProps) => React.JSX.Element> = {
  sdk: SdkIcon,
  openai: OpenAiIcon,
  langchain: LangChainIcon,
  "openai-agents": OpenAiAgentsIcon,
  otel: OtelIcon,
};

const LANGUAGE_ICONS: Record<SetupLanguage, (props: IconProps) => React.JSX.Element> = {
  typescript: TsIcon,
  python: PythonIcon,
};

export function FrameworkIcon({
  framework,
  className,
}: {
  framework: SetupFramework;
  className?: string;
}) {
  const Icon = FRAMEWORK_ICONS[framework];
  return <Icon className={cn("h-5 w-5", className)} />;
}

export function LanguageIcon({
  language,
  className,
}: {
  language: SetupLanguage;
  className?: string;
}) {
  const Icon = LANGUAGE_ICONS[language];
  return <Icon className={cn("h-5 w-5", className)} />;
}
