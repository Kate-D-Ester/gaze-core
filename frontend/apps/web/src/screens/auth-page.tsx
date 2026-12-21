import { ArrowRight, Eye, EyeOff } from "lucide-react"
import { useState } from "react"
import { AccountFrame } from "@/features/account/account-frame"
import type { AuthPageProps, PasswordFieldProps } from "./auth-page.types"

const inputStyle =
  "mt-1.5 h-12 w-full rounded-xl border border-[var(--line)] bg-[var(--background)] px-3.5 text-base text-[var(--ink)] placeholder:text-[var(--dim)]"

function PasswordField({
  confirm,
  creating,
  value,
  onChange,
}: PasswordFieldProps) {
  const [visible, setVisible] = useState(false)
  const label = confirm ? "Confirm password" : "Password"
  const id = confirm ? "confirm-password" : "password"
  return (
    <div className="relative">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        name={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={inputStyle + " pr-12"}
        placeholder={label}
        type={visible ? "text" : "password"}
        autoComplete={creating ? "new-password" : "current-password"}
        required
      />
      <button
        className="absolute right-1 bottom-1 grid size-10 place-items-center rounded-lg text-[var(--dim)] hover:bg-[var(--secondary)]"
        type="button"
        aria-label={
          (visible ? "Hide " : "Show ") +
          (confirm ? "password confirmation" : "password")
        }
        aria-controls={id}
        onClick={() => setVisible(!visible)}
      >
        {visible ? <EyeOff size={18} /> : <Eye size={18} />}
      </button>
    </div>
  )
}

export function AuthPage({
  mode,
  name,
  email,
  password,
  confirmPassword,
  busy,
  message,
  error,
  onModeChange,
  onNameChange,
  onEmailChange,
  onPasswordChange,
  onConfirmPasswordChange,
  onSignIn,
  onSignUp,
  onGoogleSignIn,
}: AuthPageProps) {
  const creating = mode === "sign-up"
  const submitLabel = creating ? "Create account" : "Sign in"
  return (
    <AccountFrame>
      <h1 className="font-serif text-[clamp(34px,4.2vw,54px)] leading-[1.05] tracking-[-0.05em]">
        {creating ? "Create " : "Welcome "}
        <em className="text-[var(--primary)]">
          {creating ? "account" : "back"}
        </em>
      </h1>
      <form
        key={mode}
        className="mt-6"
        onSubmit={(event) => {
          event.preventDefault()
          if (!busy) {
            const submit = creating ? onSignUp : onSignIn
            submit()
          }
        }}
      >
        <fieldset disabled={busy} className="grid min-w-0 gap-4">
          <button
            type="button"
            onClick={onGoogleSignIn}
            className="flex h-12 w-full items-center justify-center gap-3 rounded-xl border border-[var(--line)] font-medium hover:bg-[var(--secondary)]"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" className="size-[18px]">
              <path
                fill="#4285F4"
                d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.4a5.5 5.5 0 0 1-2.4 3.6v3h3.9c2.3-2.1 3.6-5.2 3.6-8.8Z"
              />
              <path
                fill="#34A853"
                d="M12 24c3.2 0 5.9-1.1 7.9-2.9l-3.9-3a7.2 7.2 0 0 1-10.8-3.8h-4v3.1A12 12 0 0 0 12 24Z"
              />
              <path
                fill="#FBBC05"
                d="M5.2 14.3a7.3 7.3 0 0 1 0-4.6V6.6h-4a12 12 0 0 0 0 10.8Z"
              />
              <path
                fill="#EA4335"
                d="M12 4.7c1.8 0 3.4.6 4.6 1.8L20 3.2A11.6 11.6 0 0 0 12 0 12 12 0 0 0 1.2 6.6l4 3.1a7.2 7.2 0 0 1 6.8-5Z"
              />
            </svg>
            Continue with Google
          </button>
          <div className="flex items-center gap-3 text-xs text-[var(--dim)] before:h-px before:flex-1 before:bg-[var(--line)] after:h-px after:flex-1 after:bg-[var(--line)]">
            or use email
          </div>
          {creating && (
            <label>
              Name
              <input
                className={inputStyle}
                name="name"
                autoComplete="name"
                placeholder="Name"
                value={name}
                onChange={(e) => onNameChange(e.target.value)}
                required
              />
            </label>
          )}
          <label>
            Email
            <input
              className={inputStyle}
              type="email"
              name="email"
              autoComplete="email"
              placeholder="Email"
              value={email}
              onChange={(e) => onEmailChange(e.target.value)}
              required
            />
          </label>
          <PasswordField
            creating={creating}
            value={password}
            onChange={onPasswordChange}
          />
          {creating && (
            <PasswordField
              confirm
              creating
              value={confirmPassword}
              onChange={onConfirmPasswordChange}
            />
          )}
          {error && (
            <p
              role="alert"
              className="text-red-400 in-[[data-theme=light]]:text-red-800"
            >
              {error}
            </p>
          )}
          {message && (
            <p role="status" className="text-[var(--primary)]">
              {message}
            </p>
          )}
          <button
            type="submit"
            className="mt-1 flex min-h-12 items-center justify-center gap-3 rounded-xl bg-[var(--primary)] font-semibold text-[var(--primary-foreground)] hover:brightness-105"
          >
            {busy ? "Please wait…" : submitLabel} <ArrowRight size={17} />
          </button>
        </fieldset>
      </form>
      <p className="mt-5 text-center text-[var(--dim)]">
        {creating ? "Already have an account?" : "New to GazeCore?"}{" "}
        <button
          type="button"
          className="font-medium text-[var(--primary)] hover:underline"
          disabled={busy}
          onClick={() => onModeChange(creating ? "sign-in" : "sign-up")}
        >
          {creating ? "Sign in" : "Create account"}
        </button>
      </p>
    </AccountFrame>
  )
}
