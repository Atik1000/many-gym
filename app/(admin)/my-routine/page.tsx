import { Suspense } from "react";
import MyRoutine from "@/components/routine/MyRoutine";

export const metadata = { title: "My Routine · manygym" };

// Anyone signed in: the workout and diet plans their own gym memberships carry. Suspense: it reads ?tab= and ?gym=.
export default function Page() {
  return (
    <Suspense>
      <MyRoutine />
    </Suspense>
  );
}
