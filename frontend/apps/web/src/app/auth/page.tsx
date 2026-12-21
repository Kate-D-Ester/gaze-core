import { AccountPage } from "@/features/account/account-page"

export const dynamic = "force-dynamic"
export const metadata = { title: "Sign in · GazeCore" }

export default function Page() {
  return <AccountPage view="auth" />
}
