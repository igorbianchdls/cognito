"use client";

import { type FormEvent, type ReactNode, useMemo, useState } from "react";
import Link from "next/link";
import { PortalInvitations } from "@/products/portaldocontador/frontend/PortalInvitations";
import { UserProfile } from "@clerk/nextjs";
import {
  ArrowRight,
  Bot,
  BookOpen,
  Boxes,
  Building2,
  FileUp,
  Landmark,
  ShoppingCart,
  KeyRound,
  Loader2,
  MessageCircle,
  ReceiptText,
  User,
  Users,
  type LucideIcon,
} from "lucide-react";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { clerkUserProfileAppearance } from "@/products/auth/frontend/components/ClerkAuthShell";
import {
  updateSettingsMember,
  updateSettingsProfile,
  updateSettingsWorkspace,
} from "@/products/auth/frontend/services/settingsApi";
import type { AuthTenantRole } from "@/products/auth/shared/authContracts";
import type { ErpAccessProfile } from "@/products/erp/shared/professionalContracts";
import type {
  UpdateMemberInput,
  SettingsMember,
  SettingsSection,
  SettingsState,
  WorkspaceMemberStatus,
} from "@/products/auth/shared/settingsContracts";
import { CategoriaConfig } from "@/products/plataforma/frontend/empresa/CategoriaConfig";
import { ConfirmacoesIa } from "@/products/auth/frontend/components/ConfirmacoesIa";
import { ErpSettingsSection, type ErpSettingsSectionId } from "@/products/erp/frontend/modules/configuracoes/ErpSettingsSections";

type SettingsPanelProps = {
  initialState: SettingsState;
  variant?: "modal" | "page";
  initialSection?: SettingsSection;
};

type SaveState = "idle" | "saving" | "saved" | "error";

const ROLE_LABELS: Record<AuthTenantRole, string> = {
  admin: "Administrador",
  member: "Membro",
  owner: "Proprietário",
  viewer: "Visualizador",
};

const STATUS_LABELS: Record<WorkspaceMemberStatus, string> = {
  active: "Ativo",
  invited: "Convidado",
  suspended: "Suspenso",
};

const ERP_PROFILES: Array<[ErpAccessProfile, string]> = [
  ["administrador", "Administrador"],
  ["consulta", "Consulta"],
  ["financeiro", "Financeiro"],
  ["vendas", "Vendas"],
  ["caixa", "Operador de caixa"],
  ["compras", "Compras"],
  ["estoque", "Estoque"],
  ["contador", "Contador"],
];

type NavItem = { icon: LucideIcon; label: string; hint: string; value: SettingsSection };

// Uma página só, como no Conta Azul: o geral da conta e da empresa e, abaixo, as configurações do ERP.
const NAV_GROUPS: Array<{ title: string; items: NavItem[] }> = [
  {
    title: "Geral",
    items: [
      { icon: User, label: "Minha conta", hint: "Perfil, senha e login", value: "conta" },
      { icon: Building2, label: "Empresa", hint: "Dados, categoria e integrações", value: "empresa" },
      { icon: Users, label: "Membros e acessos", hint: "Quem entra e o que pode fazer", value: "membros" },
      { icon: Bot, label: "IA e chat", hint: "Quando a IA confirma antes de gravar", value: "ia" },
      { icon: KeyRound, label: "Tokens", hint: "Acesso para agentes e sistemas", value: "tokens" },
    ],
  },
  {
    title: "ERP",
    items: [
      { icon: ReceiptText, label: "Notas fiscais", hint: "Dados fiscais, certificado e regras", value: "notas" },
      { icon: ShoppingCart, label: "Vendas", hint: "Numeração e e-mail", value: "vendas" },
      { icon: Boxes, label: "Estoque", hint: "Estoque na venda e negativo", value: "estoque" },
      { icon: Landmark, label: "Financeiro", hint: "Aprovações, cobrança e pagamentos", value: "financeiro" },
      { icon: BookOpen, label: "Contabilidade", hint: "Plano de contas e fechamentos", value: "contabilidade" },
      { icon: FileUp, label: "Importar e exportar", hint: "Planilhas e rotinas", value: "importar" },
    ],
  },
];
const ERP_SECTIONS: SettingsSection[] = ["notas", "vendas", "estoque", "financeiro", "contabilidade", "importar"];

function getInitials(name: string | null | undefined, email: string) {
  const source = name || email;
  const parts = source
    .replace(/@.*/, "")
    .split(/\s|[._-]/)
    .filter(Boolean);
  return (parts[0]?.[0] || "C").concat(parts[1]?.[0] || "").toUpperCase();
}

const errorText = (error: unknown) =>
  error instanceof Error ? error.message : "Não foi possível salvar.";

function StatusMessage({ error, state }: { error: string | null; state: SaveState }) {
  if (state === "saved")
    return <span role="status" className="text-sm text-emerald-700">Salvo.</span>;
  if (state === "error")
    return <span role="alert" className="text-sm text-red-600">{error}</span>;
  return null;
}

function MemberAvatar({ member }: { member: SettingsMember }) {
  const label = member.fullName || member.email;
  return (
    <Avatar className="size-10 rounded-full">
      <AvatarImage alt={label} src={member.avatarUrl || ""} />
      <AvatarFallback className="rounded-full bg-slate-100 text-xs font-semibold text-slate-700">
        {getInitials(member.fullName, member.email)}
      </AvatarFallback>
    </Avatar>
  );
}

/** Um bloco da página: título, explicação curta e o conteúdo. */
function Card({
  title,
  description,
  children,
  footer,
}: {
  title: string;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white">
      <header className="px-6 pt-5">
        <h3 className="text-base font-semibold text-slate-950">{title}</h3>
        {description ? <p className="mt-1 text-sm text-slate-600">{description}</p> : null}
      </header>
      <div className="px-6 py-5">{children}</div>
      {footer ? (
        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-100 px-6 py-3">
          {footer}
        </div>
      ) : null}
    </section>
  );
}

function Field({ label, help, children }: { label: string; help?: string; children: ReactNode }) {
  return (
    <label className="grid content-start gap-1.5 text-sm">
      <span className="font-medium text-slate-900">{label}</span>
      {children}
      {help ? <span className="text-xs text-slate-500">{help}</span> : null}
    </label>
  );
}

function ShortcutRow({
  href,
  icon: Icon,
  title,
  description,
}: {
  href: string;
  icon: LucideIcon;
  title: string;
  description: string;
}) {
  return (
    <Link
      href={href}
      className="flex items-center gap-4 py-4 text-left transition first:pt-0 last:pb-0 hover:text-slate-950"
    >
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
        <Icon className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium text-slate-950">{title}</span>
        <span className="block text-sm text-slate-600">{description}</span>
      </span>
      <ArrowRight className="size-4 shrink-0 text-slate-400" aria-hidden />
    </Link>
  );
}

// Permissões comerciais do membro: vendedor que o representa, se vê só as próprias vendas e o desconto máximo.
function MemberCommercialRules({
  disabled,
  member,
  onSave,
  sellers,
}: {
  disabled: boolean;
  member: SettingsMember;
  onSave: (patch: Omit<UpdateMemberInput, "userId">) => void;
  sellers: SettingsState["sellers"];
}) {
  const [discount, setDiscount] = useState(
    member.maxDiscountPercent == null ? "" : String(member.maxDiscountPercent),
  );
  function saveDiscount() {
    const value = discount.trim() === "" ? null : Number(discount.replace(",", "."));
    if (value === (member.maxDiscountPercent ?? null)) return;
    onSave({ maxDiscountPercent: value });
  }
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <Field label="Vendedor vinculado">
        <Select
          disabled={disabled}
          value={member.sellerId ? String(member.sellerId) : "none"}
          onValueChange={(value) => onSave({ sellerId: value === "none" ? null : Number(value) })}
        >
          <SelectTrigger aria-label="Vendedor" className="w-full border border-slate-200 bg-white">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">Nenhum</SelectItem>
            {sellers.map((seller) => (
              <SelectItem key={seller.id} value={String(seller.id)}>
                {seller.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field label="Vendas que vê">
        <Select
          disabled={disabled || !member.sellerId}
          value={member.salesScope || "todas"}
          onValueChange={(value) => onSave({ salesScope: value as "todas" | "proprias" })}
        >
          <SelectTrigger aria-label="Escopo de vendas" className="w-full border border-slate-200 bg-white">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="todas">Todas as vendas</SelectItem>
            <SelectItem value="proprias">Só as próprias</SelectItem>
          </SelectContent>
        </Select>
      </Field>
      <Field label="Desconto máximo (%)">
        <Input
          aria-label="Desconto máximo (%)"
          className="border border-slate-200 bg-white"
          disabled={disabled}
          inputMode="decimal"
          onBlur={saveDiscount}
          onChange={(event) => setDiscount(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") saveDiscount();
          }}
          placeholder="Sem limite"
          value={discount}
        />
      </Field>
    </div>
  );
}

/** Configurações da conta e da empresa: Minha conta, Empresa e Membros e acessos (página /configuracoes e janela do menu do usuário). */
export default function SettingsPanel({
  initialState,
  variant = "modal",
  initialSection = "conta",
}: SettingsPanelProps) {
  const [activeSection, setActiveSection] = useState<SettingsSection>(initialSection);
  const [state, setState] = useState(initialState);
  const [profileName, setProfileName] = useState(initialState.profile.fullName || "");
  const [workspaceName, setWorkspaceName] = useState(initialState.workspace.name);
  const [workspaceSlug, setWorkspaceSlug] = useState(initialState.workspace.slug || "");
  const [profileSave, setProfileSave] = useState<SaveState>("idle");
  const [workspaceSave, setWorkspaceSave] = useState<SaveState>("idle");
  const [membersSave, setMembersSave] = useState<Record<number, SaveState>>({});
  const [error, setError] = useState<string | null>(null);

  const canManageWorkspace = useMemo(
    () => ["owner", "admin"].includes(state.currentUserRole),
    [state.currentUserRole],
  );

  function choose(section: SettingsSection) {
    setActiveSection(section);
    setError(null);
    if (variant === "page") window.history.replaceState(null, "", `/configuracoes?secao=${section}`);
  }

  async function submitProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setProfileSave("saving");
    try {
      const profile = await updateSettingsProfile({ fullName: profileName });
      setState((current) => ({ ...current, profile }));
      setProfileName(profile.fullName || "");
      setProfileSave("saved");
    } catch (saveError) {
      setError(errorText(saveError));
      setProfileSave("error");
    }
  }

  async function submitWorkspace(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setWorkspaceSave("saving");
    try {
      const workspace = await updateSettingsWorkspace({ name: workspaceName, slug: workspaceSlug });
      setState((current) => ({ ...current, workspace }));
      setWorkspaceName(workspace.name);
      setWorkspaceSlug(workspace.slug || "");
      setWorkspaceSave("saved");
    } catch (saveError) {
      setError(errorText(saveError));
      setWorkspaceSave("error");
    }
  }

  async function saveMember(userId: number, patch: Omit<UpdateMemberInput, "userId">) {
    setError(null);
    setMembersSave((current) => ({ ...current, [userId]: "saving" }));
    try {
      const member = await updateSettingsMember({ userId, ...patch });
      setState((current) => ({
        ...current,
        members: current.members.map((item) => (item.userId === member.userId ? member : item)),
      }));
      setMembersSave((current) => ({ ...current, [userId]: "saved" }));
    } catch (saveError) {
      setError(errorText(saveError));
      setMembersSave((current) => ({ ...current, [userId]: "error" }));
    }
  }

  const shellClass =
    variant === "modal"
      ? "grid h-[min(720px,88vh)] overflow-hidden rounded-lg bg-white text-slate-950 md:grid-cols-[232px_1fr]"
      : "grid min-h-[640px] overflow-hidden rounded-xl border border-slate-200 bg-white text-slate-950 md:grid-cols-[248px_1fr]";

  const ownerLocked = (member: SettingsMember) =>
    state.currentUserRole !== "owner" && member.role === "owner";

  return (
    <div className={shellClass}>
      <aside className="flex min-h-0 flex-col border-b border-slate-200 bg-slate-50 px-3 py-5 md:border-b-0 md:border-r md:py-6">
        {variant === "modal" ? (
          <div className="px-3 pb-4">
            <h2 className="text-lg font-semibold tracking-tight text-slate-950">Configurações</h2>
            <p className="mt-0.5 truncate text-sm text-slate-600">{state.workspace.name}</p>
          </div>
        ) : null}
        <nav aria-label="Seções das configurações" className="grid gap-4">
          {NAV_GROUPS.map((group) => (
            <div key={group.title} className="grid gap-1">
              <p className="px-3 pb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{group.title}</p>
              {group.items.map((item) => {
                const Icon = item.icon;
                const isActive = activeSection === item.value;
                return (
                  <button
                    aria-current={isActive ? "page" : undefined}
                    className={`flex items-start gap-3 rounded-lg px-3 py-2 text-left transition ${
                      isActive ? "bg-white text-slate-950 shadow-sm ring-1 ring-slate-200" : "text-slate-600 hover:bg-slate-100 hover:text-slate-950"
                    }`}
                    key={item.value}
                    onClick={() => choose(item.value)}
                    type="button"
                  >
                    <Icon className="mt-0.5 size-4 shrink-0" />
                    <span className="min-w-0">
                      <span className="block text-sm font-medium">{item.label}</span>
                      <span className="hidden text-xs text-slate-500 md:block">{item.hint}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          ))}
        </nav>
      </aside>

      <div className="min-h-0 overflow-y-auto bg-slate-50/40 px-5 py-6 md:px-8">
        <div className="mx-auto grid max-w-3xl gap-5">
          {activeSection === "conta" ? (
            <>
              <h2 className="text-xl font-semibold tracking-tight text-slate-950">Minha conta</h2>
              <form onSubmit={submitProfile}>
                <Card
                  title="Perfil"
                  description="Como você aparece para a equipe nos registros, comentários e atribuições."
                  footer={
                    <>
                      <StatusMessage error={error} state={profileSave} />
                      <Button disabled={profileSave === "saving"} type="submit">
                        {profileSave === "saving" ? <Loader2 className="size-4 animate-spin" /> : null}
                        Salvar perfil
                      </Button>
                    </>
                  }
                >
                  <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
                    <Avatar className="size-14 rounded-full">
                      <AvatarImage alt={state.profile.fullName || state.profile.email} src={state.profile.avatarUrl || ""} />
                      <AvatarFallback className="rounded-full bg-slate-100 text-sm font-semibold text-slate-700">
                        {getInitials(state.profile.fullName, state.profile.email)}
                      </AvatarFallback>
                    </Avatar>
                    <div className="grid flex-1 gap-4 sm:grid-cols-2">
                      <Field label="Nome completo">
                        <Input
                          className="bg-white"
                          value={profileName}
                          onChange={(event) => {
                            setProfileName(event.target.value);
                            setProfileSave("idle");
                          }}
                        />
                      </Field>
                      <Field label="E-mail" help="É o e-mail de login. Para trocar, use Segurança e login abaixo.">
                        <Input className="bg-slate-50" readOnly value={state.profile.email} />
                      </Field>
                    </div>
                  </div>
                </Card>
              </form>
              <Card
                title="Segurança e login"
                description="Senha, verificação em duas etapas, e-mails, contas conectadas e aparelhos com sessão aberta."
              >
                <div className="[&_.cl-footer]:hidden [&_.cl-navbar]:hidden [&_.cl-navbarMobileMenuRow]:hidden [&_.cl-profileSection__danger]:rounded-md [&_.cl-profileSection__danger]:border [&_.cl-profileSection__danger]:border-red-200 [&_.cl-profileSection__danger]:bg-red-50/60 [&_.cl-profileSection__danger]:px-4">
                  <UserProfile appearance={clerkUserProfileAppearance} routing="hash" />
                </div>
              </Card>
            </>
          ) : null}

          {activeSection === "empresa" ? (
            <>
              <h2 className="text-xl font-semibold tracking-tight text-slate-950">Empresa</h2>
              <form onSubmit={submitWorkspace}>
                <Card
                  title="Dados da empresa"
                  description={
                    canManageWorkspace
                      ? "O nome aparece no menu, nos documentos e nos convites."
                      : `Só proprietários e administradores podem alterar. Seu papel: ${ROLE_LABELS[state.currentUserRole]}.`
                  }
                  footer={
                    canManageWorkspace ? (
                      <>
                        <StatusMessage error={error} state={workspaceSave} />
                        <Button disabled={workspaceSave === "saving"} type="submit">
                          {workspaceSave === "saving" ? <Loader2 className="size-4 animate-spin" /> : null}
                          Salvar dados
                        </Button>
                      </>
                    ) : undefined
                  }
                >
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Nome da empresa">
                      <Input
                        className="bg-white"
                        disabled={!canManageWorkspace}
                        value={workspaceName}
                        onChange={(event) => {
                          setWorkspaceName(event.target.value);
                          setWorkspaceSave("idle");
                        }}
                      />
                    </Field>
                    <Field label="Identificador" help="Usado nos endereços internos: letras minúsculas, números e hífens.">
                      <Input
                        className="bg-white"
                        disabled={!canManageWorkspace}
                        value={workspaceSlug}
                        onChange={(event) => {
                          setWorkspaceSlug(event.target.value);
                          setWorkspaceSave("idle");
                        }}
                      />
                    </Field>
                  </div>
                </Card>
              </form>
              <CategoriaConfig />
              <Card title="Integrações e ajustes" description="Configurações que ficam em cada produto. As do ERP estão no menu ao lado.">
                <div className="divide-y divide-slate-100">
                  <ShortcutRow
                    href="/atendimento/canais"
                    icon={MessageCircle}
                    title="WhatsApp, Instagram e Messenger"
                    description="Conectar os canais da caixa de entrada."
                  />
                  <ShortcutRow
                    href="/crm/configuracoes"
                    icon={Users}
                    title="CRM"
                    description="Etiquetas, respostas rápidas, horário, equipes e IA do atendimento."
                  />
                </div>
              </Card>
            </>
          ) : null}

          {activeSection === "membros" ? (
            <>
              <div>
                <h2 className="text-xl font-semibold tracking-tight text-slate-950">Membros e acessos</h2>
                <p className="mt-1 text-sm text-slate-600">
                  O papel define o que a pessoa faz na empresa; o perfil no ERP, quais áreas ela vê e altera.
                  {canManageWorkspace ? "" : " Só proprietários e administradores podem alterar."}
                </p>
              </div>
              {error && Object.values(membersSave).includes("error") ? (
                <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>
              ) : null}
              {state.members.map((member) => {
                const memberSave = membersSave[member.userId] || "idle";
                const busy = memberSave === "saving";
                const isAdmin = ["owner", "admin"].includes(member.role);
                return (
                  <section
                    aria-label={member.fullName || member.email}
                    className="grid gap-5 rounded-xl border border-slate-200 bg-white p-5"
                    key={member.userId}
                  >
                    <div className="flex flex-wrap items-center gap-3">
                      <MemberAvatar member={member} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-slate-950">{member.fullName || member.email}</p>
                        <p className="truncate text-sm text-slate-500">{member.email}</p>
                      </div>
                      {busy ? <Loader2 className="size-4 animate-spin text-slate-500" /> : memberSave === "saved" ? <span className="text-sm text-emerald-700">Salvo.</span> : null}
                      {member.syncPending ? <span className="text-xs text-amber-700">Sincronização de acesso pendente.</span> : null}
                    </div>
                    <div className="grid gap-3 sm:grid-cols-3">
                      <Field label="Papel na empresa">
                        <Select
                          disabled={!canManageWorkspace || busy || ownerLocked(member)}
                          value={member.role}
                          onValueChange={(value) => void saveMember(member.userId, { role: value as AuthTenantRole })}
                        >
                          <SelectTrigger aria-label="Papel na empresa" className="w-full border border-slate-200 bg-white">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {Object.entries(ROLE_LABELS).map(([value, label]) => (
                              <SelectItem key={value} value={value} disabled={value === "owner" && state.currentUserRole !== "owner"}>
                                {label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </Field>
                      <Field label="Perfil no ERP">
                        <Select
                          disabled={!canManageWorkspace || busy || isAdmin}
                          value={member.profileId}
                          onValueChange={(value) => void saveMember(member.userId, { profileId: value as ErpAccessProfile })}
                        >
                          <SelectTrigger aria-label="Perfil de acesso" className="w-full border border-slate-200 bg-white">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {ERP_PROFILES.map(([profile, label]) => (
                              <SelectItem key={profile} value={profile} disabled={profile === "administrador" && !isAdmin}>
                                {label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </Field>
                      <Field label="Situação">
                        <Select
                          disabled={!canManageWorkspace || busy || ownerLocked(member)}
                          value={member.status}
                          onValueChange={(value) => void saveMember(member.userId, { status: value as WorkspaceMemberStatus })}
                        >
                          <SelectTrigger aria-label="Situação" className="w-full border border-slate-200 bg-white">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {Object.entries(STATUS_LABELS)
                              .filter(([value]) => value !== "invited")
                              .map(([value, label]) => (
                                <SelectItem key={value} value={value}>
                                  {label}
                                </SelectItem>
                              ))}
                          </SelectContent>
                        </Select>
                      </Field>
                    </div>
                    {isAdmin ? null : (
                      <div className="grid gap-3 border-t border-slate-100 pt-4">
                        <p className="text-sm font-medium text-slate-900">Vendas</p>
                        <MemberCommercialRules
                          disabled={!canManageWorkspace || busy}
                          member={member}
                          onSave={(patch) => void saveMember(member.userId, patch)}
                          sellers={state.sellers}
                        />
                      </div>
                    )}
                    <label className="flex items-center gap-2 border-t border-slate-100 pt-4 text-sm text-slate-700">
                      <input
                        type="checkbox"
                        className="size-4"
                        checked={member.portalAccess === true}
                        disabled={!canManageWorkspace || busy || ownerLocked(member)}
                        onChange={(e) => void saveMember(member.userId, { portalAccess: e.target.checked })}
                      />
                      Acesso ao Portal do Contador
                      <span className="text-xs text-slate-500">(somente consultas)</span>
                    </label>
                  </section>
                );
              })}
              {canManageWorkspace ? (
                <section className="rounded-xl border border-slate-200 bg-white p-5">
                  <PortalInvitations companyId={state.workspace.id} />
                </section>
              ) : null}
            </>
          ) : null}

          {activeSection === "ia" ? <ConfirmacoesIa /> : null}

          {activeSection === "tokens" ? (
            <>
              <div>
                <h2 className="text-xl font-semibold tracking-tight text-slate-950">Tokens</h2>
                <p className="mt-1 text-sm text-slate-600">Chaves para agentes de IA e outros sistemas usarem o ERP, o CRM e os outros produtos.</p>
              </div>
              <Card title="Tokens de acesso">
                <ShortcutRow
                  href="/configuracoes/api"
                  icon={KeyRound}
                  title="Gerenciar tokens"
                  description="Criar, ver o uso e revogar as chaves da empresa."
                />
              </Card>
            </>
          ) : null}

          {ERP_SECTIONS.includes(activeSection) ? (
            <ErpSettingsSection key={activeSection} section={activeSection as ErpSettingsSectionId} />
          ) : null}
        </div>
      </div>
    </div>
  );
}
