import MyDietPlans from "@/components/diet/MyDietPlans";

export const metadata = { title: "My Diet Plan · manygym" };

// Anyone signed in: it lists the plans their own gym memberships carry.
export default function Page() {
  return <MyDietPlans />;
}
