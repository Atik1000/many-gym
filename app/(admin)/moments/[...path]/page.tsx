import { Suspense } from "react";
import MomentLinkPage from "@/components/studio/MomentLinkPage";
import { card } from "@/lib/ui";

export const metadata = { title: "Moments · manygym" };

// A moments container (`/moments/{user_id}`, `/moments/gyms/{gym_id}`) or one moment in it (the same path plus
// the moment's id). No permission gate: what the opener may see is decided by the server for *their* account.
export default function Page() {
  return (
    <Suspense fallback={<div className={`${card} h-[400px] animate-pulse`} />}>
      <MomentLinkPage />
    </Suspense>
  );
}
