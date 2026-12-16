"use client";

import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";

export function PrintButton() {
  return (
    <Button onClick={() => window.print()} className="print:hidden flex items-center gap-2">
      <Printer size={14} /> Print / Save PDF Receipt
    </Button>
  );
}
