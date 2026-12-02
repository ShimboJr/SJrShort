"use client";

import { Mail, MessageCircle, Send, Share2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";

interface ShareButtonProps {
  shortUrl: string;
}

export function ShareButton({ shortUrl }: ShareButtonProps) {
  const [open, setOpen] = useState(false);

  const encodedUrl = encodeURIComponent(shortUrl);
  const encodedText = encodeURIComponent(`Check out this link: ${shortUrl}`);

  const shareLinks = [
    {
      label: "WhatsApp",
      href: `https://wa.me/?text=${encodedText}`,
      icon: MessageCircle,
    },
    {
      label: "X (Twitter)",
      href: `https://twitter.com/intent/tweet?url=${encodedUrl}`,
      icon: Share2,
    },
    {
      label: "Telegram",
      href: `https://t.me/share/url?url=${encodedUrl}`,
      icon: Send,
    },
    {
      label: "Email",
      href: `mailto:?subject=${encodeURIComponent("Shared link")}&body=${encodedText}`,
      icon: Mail,
    },
    {
      label: "Facebook",
      href: `https://www.facebook.com/sharer/sharer.php?u=${encodedUrl}`,
      icon: Share2,
    },
  ];

  async function handleNativeShare(e: React.MouseEvent<HTMLButtonElement>) {
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      e.preventDefault();
      try {
        await navigator.share({
          title: "SJR Short link",
          url: shortUrl,
        });
        return;
      } catch (err) {
        // If user cancels native share, do not open fallback; otherwise open popover.
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
      }
      setOpen(true);
    }
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="outline"
            onClick={(e) => void handleNativeShare(e)}
            className="h-11 gap-2 rounded-[8px] border-border bg-card px-4 text-sm font-medium text-foreground hover:bg-muted"
          />
        }
      >
        <Share2 className="h-4 w-4" aria-hidden="true" />
        <span>Share</span>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-52 p-1.5">
        <p className="px-2.5 py-1.5 text-xs font-medium text-muted-foreground">
          Share via
        </p>
        <div className="flex flex-col gap-0.5">
          {shareLinks.map((item) => {
            const Icon = item.icon;
            return (
              <a
                key={item.label}
                href={item.href}
                target={item.label === "Email" ? undefined : "_blank"}
                rel={item.label === "Email" ? undefined : "noopener noreferrer"}
                onClick={() => setOpen(false)}
                className="flex min-h-10 items-center gap-2.5 rounded-[6px] px-2.5 text-sm text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Icon className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                <span>{item.label}</span>
              </a>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}

