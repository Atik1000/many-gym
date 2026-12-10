import Connections from "@/components/people/Connections";

export const metadata = { title: "People · manygym" };

// A personal screen like search: any signed-in person can open it, gym or no gym.
export default function Page() {
  return <Connections />;
}
