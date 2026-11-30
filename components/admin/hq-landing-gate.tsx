"use client";

import { useCallback } from "react";
import { useRouter } from "next/navigation";
import { AdminPinGate } from "@/components/admin/admin-pin-gate";

export function HqLandingGate({ nextPath }: { nextPath: string }) {
  const router=useRouter();
  const open=useCallback(()=>router.replace(nextPath),[router,nextPath]);
  return <AdminPinGate onUnlock={open}/>;
}
