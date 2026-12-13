"use client";
import { memo } from "react";

export const UserBubble = memo(function UserBubble({ text }: { text: string }) {
  return (
    <div className="flex justify-end">
      <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl bg-primary px-3.5 py-2 text-[13.5px] text-primary-foreground">
        {text}
      </div>
    </div>
  );
});
