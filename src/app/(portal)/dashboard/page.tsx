import { redirect } from "next/navigation";

/** The dashboard of the old depositor → client cycle. The books by currency replaced it. */
export default function Page() {
  redirect("/books");
}
