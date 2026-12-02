"use client";

/**
 * The 5-digit Pin Code that protects the person's message keys.
 *
 *   setup   — choose it (twice). It can be set only once.
 *   restore — enter it: on a new device, and on every device once its 30-day session runs out. Until then the
 *             server holds new person-to-person messages back; entering it releases them all.
 *   forgot  — Forgot Pin Code: a one-time code by email, then a new Pin Code. Other devices have to enter
 *             the new one.
 *
 * The Pin Code never leaves the browser: it derives the key that encrypts the backup and the proof the server
 * checks (`lib/api/e2ee.ts`).
 */
import { useRef, useState } from "react";
import { LuKeyRound, LuLock, LuMail, LuShieldCheck } from "react-icons/lu";
import Modal from "@/components/ui/Modal";
import { MotionButton } from "@/components/ui/Motion";
import { codeProblem } from "@/lib/api/messaging-keys";
import { btnGhost, btnPrimary } from "@/lib/ui";
import type { Messaging } from "./useMessaging";

export type PinMode = "setup" | "restore" | "forgot";
const LEN = 5;
const OTP_LEN = 6;

/** Five single-digit boxes that behave like one field: type, paste, backspace across boxes. */
function PinInput({ value, onChange, label, autoFocus }: { value: string; onChange: (v: string) => void; label: string; autoFocus?: boolean }) {
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const set = (i: number, digit: string) => {
    const chars = value.padEnd(LEN, " ").split("");
    chars[i] = digit || " ";
    onChange(chars.join("").replace(/\s+$/, "").replace(/ /g, ""));
  };
  return (
    <div role="group" aria-label={label} className="flex justify-center gap-2">
      {Array.from({ length: LEN }, (_, i) => (
        <input key={i} ref={(el) => { refs.current[i] = el; }} autoFocus={autoFocus && i === 0}
          inputMode="numeric" autoComplete="off" maxLength={1} aria-label={`${label}, digit ${i + 1}`}
          type="password" value={value[i] ?? ""}
          onChange={(e) => {
            const d = e.target.value.replace(/\D/g, "").slice(-1);
            set(i, d);
            if (d && i < LEN - 1) refs.current[i + 1]?.focus();
          }}
          onKeyDown={(e) => { if (e.key === "Backspace" && !value[i] && i > 0) refs.current[i - 1]?.focus(); }}
          onPaste={(e) => {
            const digits = e.clipboardData.getData("text").replace(/\D/g, "").slice(0, LEN);
            if (!digits) return;
            e.preventDefault();
            onChange(digits);
            refs.current[Math.min(digits.length, LEN - 1)]?.focus();
          }}
          className="h-14 w-12 rounded-xl border border-line bg-background text-center text-2xl font-bold outline-none focus:border-primary focus:ring-2 focus:ring-primary/30" />
      ))}
    </div>
  );
}

type Step = "first" | "confirm" | "send" | "otp";

/** Mount with `key={mode}` so each opening starts from its first step. */
export default function PinCodeModal({ m, mode: initial, onClose }: { m: Messaging; mode: PinMode | null; onClose: () => void }) {
  const [mode, setMode] = useState<PinMode | null>(initial);
  const [step, setStep] = useState<Step>(initial === "forgot" ? "send" : "first");
  const [first, setFirst] = useState("");
  const [confirm, setConfirm] = useState("");
  const [otp, setOtp] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const close = () => { setError(""); onClose(); };
  const locked = mode === "restore" && !!m.backup?.is_locked;

  const attempt = async (fn: () => Promise<void>, done?: () => void) => {
    setBusy(true);
    setError("");
    try { await fn(); (done ?? close)(); }
    catch (e) { setError(codeProblem(e).message); }
    finally { setBusy(false); }
  };

  const startForgot = () => { setMode("forgot"); setStep("send"); setFirst(""); setConfirm(""); setOtp(""); setError(""); };
  const sendOtp = () => attempt(async () => setEmail(await m.requestPinReset()), () => { setStep("otp"); setOtp(""); });

  const submit = () => {
    if (!mode) return;
    if (step === "send") return void sendOtp();
    if (step === "otp") { if (otp.length === OTP_LEN) void attempt(() => m.checkResetOtp(otp), () => setStep("first")); return; }
    if (mode === "restore") { if (first.length === LEN) void attempt(() => m.restoreCode(first)); return; }
    if (step === "first") { if (first.length === LEN) { setStep("confirm"); setError(""); } return; }
    if (confirm !== first) { setError("Those Pin Codes don't match. Try again."); setConfirm(""); return; }
    void attempt(() => (mode === "forgot" ? m.finishPinReset(otp, first) : m.setupCode(first)));
  };

  const title = mode === "setup" ? "Set your Pin Code" : mode === "restore" ? "Enter your Pin Code" : "Forgot Pin Code";
  const sessionEnded = mode === "restore" && m.pinLocked && m.holdsBackupKey;
  const prompt =
    step === "send" ? "We'll email you a one-time code. Enter it here, then choose a new Pin Code."
      : step === "otp" ? `Enter the ${OTP_LEN}-digit code we sent to ${email || "your email"}.`
        : step === "confirm" ? "Enter the same Pin Code again to confirm it."
          : mode === "setup" ? `Choose 5 digits. You can set it only once, so pick one you'll remember. You'll enter it every ${m.pinDays} days, and on any new device, to see your messages.`
            : mode === "forgot" ? "Choose a new 5-digit Pin Code."
              : sessionEnded ? `It's been ${m.pinDays} days. Enter your Pin Code to see new messages — anything that arrived meanwhile comes through straight away.`
                : "Enter your 5-digit Pin Code to read your messages on this device. Your full history syncs once it's in.";
  const button = busy ? (step === "send" ? "Sending…" : "Checking…")
    : step === "send" ? "Email me a code" : step === "otp" ? "Verify code" : step === "confirm" ? "Save Pin Code" : mode === "restore" ? "Unlock messages" : "Next";
  const ready = step === "send" || (step === "otp" ? otp.length === OTP_LEN : (step === "confirm" ? confirm : first).length === LEN);

  return (
    <Modal open={!!mode} title={title} onClose={close}
      footer={<>
        <button className={btnGhost} onClick={close}>{mode === "setup" ? "Later" : "Cancel"}</button>
        <MotionButton className={btnPrimary} disabled={busy || locked || !ready} onClick={submit}>{button}</MotionButton>
      </>}>
      <div className="grid justify-items-center gap-3 text-center">
        <span className="grid h-14 w-14 place-items-center rounded-full bg-primary-50 text-primary-ink">
          {mode === "forgot" ? (step === "send" || step === "otp" ? <LuMail size={26} /> : <LuKeyRound size={26} />) : mode === "restore" ? <LuLock size={26} /> : <LuShieldCheck size={26} />}
        </span>
        {mode === "forgot" && step === "first" && !m.holdsBackupKey && (
          <p className="rounded-xl bg-warn-bg px-3 py-2 text-[13px] text-warn">This browser doesn&apos;t have your message keys, so a new Pin Code starts new ones. Older messages stay readable only on devices that can already read them.</p>
        )}
        <p className="max-w-sm text-muted">{prompt}</p>
        <form onSubmit={(e) => { e.preventDefault(); submit(); }} className="contents">
          {step === "otp" ? (
            <input autoFocus inputMode="numeric" autoComplete="one-time-code" maxLength={OTP_LEN} aria-label="Email code" value={otp}
              onChange={(e) => { setOtp(e.target.value.replace(/\D/g, "").slice(0, OTP_LEN)); setError(""); }}
              className="h-14 w-48 rounded-xl border border-line bg-background text-center text-2xl font-bold tracking-[.4em] outline-none focus:border-primary focus:ring-2 focus:ring-primary/30" />
          ) : step !== "send" && (
            <PinInput key={step} value={step === "confirm" ? confirm : first} onChange={(v) => { (step === "confirm" ? setConfirm : setFirst)(v); setError(""); }}
              label={step === "confirm" ? "Confirm Pin Code" : "Pin Code"} autoFocus />
          )}
        </form>
        {error && <p role="alert" className="text-sm text-bad">{error}</p>}
        {mode === "restore" && m.backup && !error && (
          <p className="text-xs text-muted">{locked ? "Too many wrong Pin Codes — try again later." : `${m.backup.remaining_attempts} attempt${m.backup.remaining_attempts === 1 ? "" : "s"} before a 30-minute lockout.`}</p>
        )}
        {mode === "restore" && <button className="text-sm font-semibold text-primary-ink" onClick={startForgot}>Forgot Pin Code?</button>}
        {step === "otp" && <button className="text-sm font-semibold text-primary-ink disabled:opacity-60" disabled={busy} onClick={() => void sendOtp()}>Send a new code</button>}
        <p className="flex items-center gap-1.5 text-xs text-muted"><LuLock size={12} />Your Pin Code never leaves this browser.</p>
      </div>
    </Modal>
  );
}
