import { Guard } from "@/components/AuthProvider";
import DietPlansPage from "@/components/diet/DietPlansPage";

export const metadata = { title: "Diet Plans · manygym" };

// the page needs the "View diet plans" permission (routines:read)
export default function Page() {
  return (
    <Guard perm="View diet plans">
      <DietPlansPage />
    </Guard>
  );
}
