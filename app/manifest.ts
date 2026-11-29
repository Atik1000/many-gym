import type { MetadataRoute } from "next";

/** Installable-app details: the name and the home-screen icons from the Manygym brand pack. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Manygym",
    short_name: "Manygym",
    description: "Gym management and community",
    start_url: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#9FE870",
    icons: [
      { src: "/android-chrome-192x192.png", sizes: "192x192", type: "image/png" },
      { src: "/android-chrome-512x512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
