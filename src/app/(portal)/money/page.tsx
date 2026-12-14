import { redirect } from "next/navigation";

/** This screen belonged to the old depositor → client cycle. The books by currency replaced it. */
export default function Page() {
  redirect("/books");
}
