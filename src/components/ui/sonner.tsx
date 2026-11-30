"use client";

import { Toaster as Sonner } from "sonner";

function Toaster() {
  return (
    <Sonner
      theme="dark"
      position="top-center"
      toastOptions={{
        classNames: {
          toast:
            "bg-card text-foreground border-border shadow-border font-sans",
          description: "text-muted-foreground",
        },
      }}
    />
  );
}

export { Toaster };
