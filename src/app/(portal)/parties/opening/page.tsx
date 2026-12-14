import { redirect } from "next/navigation";

/** A party's opening balance is entered on the party's own page, currency by currency. */
export default function Page() {
  redirect("/parties");
}
