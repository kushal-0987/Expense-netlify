import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { CheckCircle2, Eye, EyeOff, Home, KeyRound, Loader2, MailCheck, User } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Logo } from "@/components/app/Logo";
import { SocialButtons } from "@/components/app/SocialButtons";
import { listFamilyPinMembers, listPinFamilies, pinLoginByFamily } from "@/lib/pin/member-pin.functions";
import { isValidPin } from "@/lib/pin/rules";

export const Route = createFileRoute("/auth")({
  head: () => ({
    meta: [
      { title: "Sign in — Family Expense Tracker" },
      { name: "description", content: "Sign in or create an account to manage shared family expenses." },
      { property: "og:title", content: "Sign in — Family Expense Tracker" },
      { property: "og:description", content: "Sign in or create an account to manage shared family expenses." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AuthPage,
});

type Mode = "signin" | "pin" | "signup" | "forgot";

function AuthPage() {
  const navigate = useNavigate();
  const [mode, setMode] = useState<Mode>("signin");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<null | "confirm" | "reset">(null);

  // PIN login state
  const fetchFamilies = useServerFn(listPinFamilies);
  const fetchMembers = useServerFn(listFamilyPinMembers);
  const submitPinLogin = useServerFn(pinLoginByFamily);
  const [families, setFamilies] = useState<{ id: string; name: string }[]>([]);
  const [familiesLoading, setFamiliesLoading] = useState(false);
  const [familiesLoaded, setFamiliesLoaded] = useState(false);
  const [selectedFamilyId, setSelectedFamilyId] = useState("");
  const [familyMembers, setFamilyMembers] = useState<{ id: string; name: string }[]>([]);
  const [membersLoading, setMembersLoading] = useState(false);
  const [selectedMemberId, setSelectedMemberId] = useState("");
  const [pin, setPin] = useState("");
  const [showPin, setShowPin] = useState(false);

  useEffect(() => {
    if (mode !== "pin" || familiesLoaded) return;
    setFamiliesLoading(true);
    fetchFamilies()
      .then((list) => {
        setFamilies(list);
        setFamiliesLoaded(true);
        if (list.length === 1) {
          setSelectedFamilyId(list[0].id);
        }
      })
      .catch((err) => {
        toast.error(err instanceof Error ? err.message : "Could not load families");
      })
      .finally(() => setFamiliesLoading(false));
  }, [mode, familiesLoaded, fetchFamilies]);

  useEffect(() => {
    if (!selectedFamilyId) {
      setFamilyMembers([]);
      setSelectedMemberId("");
      return;
    }
    setMembersLoading(true);
    setSelectedMemberId("");
    fetchMembers({ data: { groupId: selectedFamilyId } })
      .then((list) => {
        setFamilyMembers(list);
        if (list.length === 1) {
          setSelectedMemberId(list[0].id);
        }
      })
      .catch((err) => {
        toast.error(err instanceof Error ? err.message : "Could not load family members");
      })
      .finally(() => setMembersLoading(false));
  }, [selectedFamilyId, fetchMembers]);

  useEffect(() => {
    let active = true;
    supabase.auth.getSession().then(({ data }) => {
      if (active && data.session) navigate({ to: "/dashboard", replace: true });
    });
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_IN" && session) navigate({ to: "/dashboard", replace: true });
    });
    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, [navigate]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      if (mode === "signin") {
        const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (error) throw error;
        toast.success("Welcome back!");
        navigate({ to: "/dashboard", replace: true });
      } else if (mode === "pin") {
        if (!selectedFamilyId) throw new Error("Choose your family first");
        if (!selectedMemberId) throw new Error("Choose your name");
        if (!isValidPin(pin)) throw new Error("Enter your 4 to 6 digit PIN");
        const tokens = await submitPinLogin({
          data: { groupId: selectedFamilyId, memberId: selectedMemberId, pin },
        });
        const { error } = await supabase.auth.setSession(tokens);
        if (error) throw error;
        toast.success("Welcome back!");
        navigate({ to: "/dashboard", replace: true });
      } else if (mode === "signup") {
        if (password.length < 8) throw new Error("Use at least 8 characters for your password.");
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            emailRedirectTo: `${window.location.origin}/auth`,
            data: { full_name: name.trim() },
          },
        });
        if (error) throw error;
        if (data.session) {
          toast.success("Account created successfully!");
          navigate({ to: "/dashboard", replace: true });
        } else {
          setSent("confirm");
        }
      } else {
        const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
          redirectTo: `${window.location.origin}/reset-password`,
        });
        if (error) throw error;
        setSent("reset");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid min-h-screen lg:grid-cols-[1.05fr_1fr]">
      <aside className="auth-panel relative hidden flex-col justify-between overflow-hidden p-12 lg:flex">
        <Logo />
        <div className="max-w-md space-y-6">
          <h1 className="text-4xl font-semibold leading-tight tracking-tight">
            Shared expenses, settled without the awkward conversations.
          </h1>
          <ul className="space-y-3 text-sm text-sidebar-foreground">
            {[
              "Split bills equally, by amount or by percentage",
              "See who owes whom at a glance",
              "Settle up in the fewest payments possible",
            ].map((t) => (
              <li key={t} className="flex items-center gap-3">
                <CheckCircle2 className="h-5 w-5 text-primary" />
                {t}
              </li>
            ))}
          </ul>
        </div>
        <p className="text-xs text-sidebar-foreground">Built for families, flatmates and friends.</p>
      </aside>

      <main className="flex items-center justify-center bg-background px-5 py-12">
        <div className="w-full max-w-md">
          <div className="mb-8 lg:hidden">
            <Logo tone="dark" />
          </div>

          {sent ? (
            <div className="card-surface space-y-4 p-8 text-center fade-up">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-primary-soft text-primary">
                <MailCheck className="h-6 w-6" />
              </div>
              <h2 className="text-xl font-bold">Check your email</h2>
              <p className="text-sm text-muted-foreground">
                {sent === "confirm"
                  ? `We sent a confirmation link to ${email}. Open it to activate your account.`
                  : `If an account exists for ${email}, you'll get a link to choose a new password.`}
              </p>
              <Button variant="outline" onClick={() => { setSent(null); setMode("signin"); }}>
                Back to sign in
              </Button>
            </div>
          ) : (
            <div className="card-surface p-6 sm:p-8 fade-up">
              <h2 className="text-2xl font-semibold tracking-tight">
                {mode === "signin"
                  ? "Welcome back"
                  : mode === "pin"
                    ? "Sign in with PIN"
                    : mode === "signup"
                      ? "Create your account"
                      : "Reset your password"}
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">
                {mode === "forgot"
                  ? "Enter your email and we'll send you a reset link."
                  : mode === "pin"
                    ? "Choose your family, pick your name and enter your PIN."
                    : "Manage your household money together."}
              </p>

              {mode !== "forgot" && (
                <Tabs value={mode} onValueChange={(v) => setMode(v as Mode)} className="mt-6">
                  <TabsList className="grid w-full grid-cols-3">
                    <TabsTrigger value="signin">Sign in</TabsTrigger>
                    <TabsTrigger
                      value="pin"
                      className="gap-1.5 font-semibold text-primary data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"
                    >
                      <KeyRound className="h-3.5 w-3.5" />
                      PIN Login
                    </TabsTrigger>
                    <TabsTrigger value="signup">Sign up</TabsTrigger>
                  </TabsList>
                </Tabs>
              )}

              {mode === "signin" && (
                <button
                  type="button"
                  onClick={() => setMode("pin")}
                  className="mt-4 flex w-full items-center justify-between gap-3 rounded-xl border border-primary/35 bg-primary-soft/60 px-4 py-3 text-left transition hover:border-primary hover:bg-primary-soft"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-sm">
                      <KeyRound className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-foreground">Login with Family PIN</div>
                      <div className="truncate text-xs text-muted-foreground">Select your family &amp; name — no password needed</div>
                    </div>
                  </div>
                  <span className="shrink-0 rounded-full bg-primary/15 px-2.5 py-0.5 text-[11px] font-bold text-primary">
                    Quick
                  </span>
                </button>
              )}

              <form onSubmit={submit} className="mt-6 space-y-4">
                {mode === "pin" ? (
                  <>
                    {familiesLoading ? (
                      <div className="flex items-center justify-center gap-2 py-6 text-sm text-muted-foreground">
                        <Loader2 className="h-4 w-4 animate-spin" /> Loading families…
                      </div>
                    ) : families.length === 0 ? (
                      <div className="rounded-xl border border-dashed p-4 text-center text-sm text-muted-foreground">
                        No families have PIN login enabled yet. Ask your family admin to set a PIN for you in <strong>Members</strong>.
                      </div>
                    ) : (
                      <>
                        <div className="relative overflow-hidden rounded-xl border-2 border-primary bg-primary-soft p-4 shadow-glow">
                          <span aria-hidden className="absolute inset-y-0 left-0 w-1.5 bg-gradient-primary" />
                          <div className="space-y-2 pl-2">
                            <Label className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-primary">
                              <Home className="h-3.5 w-3.5" /> Step 1 · Select family
                            </Label>
                            <Select value={selectedFamilyId} onValueChange={setSelectedFamilyId}>
                              <SelectTrigger className="h-11 bg-card text-base font-semibold">
                                <SelectValue placeholder="Choose your family" />
                              </SelectTrigger>
                              <SelectContent>
                                {families.map((f) => (
                                  <SelectItem key={f.id} value={f.id}>{f.name}</SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          <Label className="flex items-center gap-1.5">
                            <User className="h-3.5 w-3.5 text-primary" /> Select your name
                          </Label>
                          <Select
                            value={selectedMemberId}
                            onValueChange={setSelectedMemberId}
                            disabled={!selectedFamilyId || membersLoading}
                          >
                            <SelectTrigger>
                              <SelectValue
                                placeholder={
                                  membersLoading
                                    ? "Loading members…"
                                    : !selectedFamilyId
                                      ? "Select a family first"
                                      : "Choose your name"
                                }
                              />
                            </SelectTrigger>
                            <SelectContent>
                              {familyMembers.map((m) => (
                                <SelectItem key={m.id} value={m.id}>{m.name}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>

                        <div className="space-y-1.5">
                          <Label htmlFor="pin-login-input">4–6 digit PIN</Label>
                          <div className="relative">
                            <Input
                              id="pin-login-input"
                              type={showPin ? "text" : "password"}
                              inputMode="numeric"
                              maxLength={6}
                              required
                              value={pin}
                              onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
                              placeholder="••••"
                              autoComplete="one-time-code"
                              className="pr-10 tracking-widest"
                            />
                            <button
                              type="button"
                              onClick={() => setShowPin((v) => !v)}
                              aria-label={showPin ? "Hide PIN" : "Show PIN"}
                              className="absolute inset-y-0 right-0 flex items-center px-3 text-muted-foreground transition-colors hover:text-foreground"
                            >
                              {showPin ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                            </button>
                          </div>
                        </div>

                        <Button
                          type="submit"
                          size="lg"
                          className="w-full bg-gradient-primary shadow-glow"
                          disabled={busy || !selectedFamilyId || !selectedMemberId || !isValidPin(pin)}
                        >
                          {busy ? <Loader2 className="animate-spin" /> : <KeyRound className="h-4 w-4" />}
                          Sign in with PIN
                        </Button>
                      </>
                    )}
                  </>
                ) : (
                  <>
                    {mode === "signup" && (
                      <div className="space-y-1.5">
                        <Label htmlFor="name">Full name</Label>
                        <Input id="name" required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder="Kushal Pokhrel" autoComplete="name" />
                      </div>
                    )}
                    <div className="space-y-1.5">
                      <Label htmlFor="email">Email</Label>
                      <Input id="email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" autoComplete="email" />
                    </div>
                    {mode !== "forgot" && (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <Label htmlFor="password">Password</Label>
                          {mode === "signin" && (
                            <button type="button" className="text-xs font-semibold text-primary hover:underline" onClick={() => setMode("forgot")}>
                              Forgot password?
                            </button>
                          )}
                        </div>
                        <div className="relative">
                          <Input
                            id="password"
                            type={showPassword ? "text" : "password"}
                            required
                            minLength={mode === "signup" ? 8 : 1}
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            placeholder="••••••••"
                            autoComplete={mode === "signup" ? "new-password" : "current-password"}
                            className="pr-10"
                          />
                          <button
                            type="button"
                            onClick={() => setShowPassword((v) => !v)}
                            aria-label={showPassword ? "Hide password" : "Show password"}
                            className="absolute inset-y-0 right-0 flex items-center px-3 text-muted-foreground transition-colors hover:text-foreground"
                          >
                            {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                          </button>
                        </div>
                      </div>
                    )}
                    <Button type="submit" size="lg" className="w-full" disabled={busy}>
                      {busy && <Loader2 className="animate-spin" />}
                      {mode === "signin" ? "Sign in" : mode === "signup" ? "Create account" : "Send reset link"}
                    </Button>
                    {mode === "forgot" && (
                      <Button type="button" variant="ghost" className="w-full" onClick={() => setMode("signin")}>
                        Back to sign in
                      </Button>
                    )}
                  </>
                )}
              </form>

              {mode !== "forgot" && (
                <>
                  <div className="my-6 flex items-center gap-3 text-xs text-muted-foreground">
                    <div className="h-px flex-1 bg-border" />
                    or
                    <div className="h-px flex-1 bg-border" />
                  </div>
                  <SocialButtons />
                </>
              )}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
