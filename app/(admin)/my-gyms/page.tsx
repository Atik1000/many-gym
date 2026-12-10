import MyGyms from "@/components/gyms/MyGyms";

export const metadata = { title: "My Gyms · manygym" };

// Anyone signed in: the gyms they own, work at or belong to.
export default function Page() {
  return <MyGyms />;
}
