"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/routing";
import { AdminPairBiodataCompareModal } from "@/components/AdminPairBiodataCompareModal";
import { AUTH_TOKEN_KEY } from "@/lib/api";
import {
  listAdminInterests,
  type AdminInterestFilter,
  type AdminInterestLeg,
  type AdminMemberSummary,
  type AdminRelationshipRow,
} from "@/lib/admin-interests";
import { resolveMemberDistrict } from "@/lib/member-display";
import { useMemberDropdowns } from "@/hooks/use-member-dropdowns";
import type { DropdownMap } from "@/lib/api";

function canComparePair(row: AdminRelationshipRow): boolean {
  if (row.hasInactiveMember) return false;
  if (!row.memberA.isActive || !row.memberB.isActive) return false;
  if (!row.memberA.profileId || !row.memberB.profileId) return false;
  if (row.connection?.endedAt) return false;
  const activeConnection = row.connection != null;
  const pendingInterest =
    row.interestAtoB?.status === "pending" ||
    row.interestBtoA?.status === "pending";
  const acceptedInterest =
    row.interestAtoB?.status === "accepted" ||
    row.interestBtoA?.status === "accepted";
  // Pending interest or mutual connection (level 1+) / accepted interest.
  return activeConnection || pendingInterest || acceptedInterest;
}

type AdminInterestsPanelProps = {
  onError: (message: string | null) => void;
};

function display(value: string | null | undefined) {
  return value?.trim() ? value : "—";
}

function interestStatusClass(status: AdminInterestLeg["status"]) {
  switch (status) {
    case "accepted":
      return "bg-emerald-100 text-emerald-800";
    case "declined":
      return "bg-red-100 text-red-800";
    case "pending":
      return "bg-amber-100 text-amber-900";
    case "ended":
      return "bg-zinc-200 text-zinc-800";
    default:
      return "bg-zinc-100 text-zinc-700";
  }
}

function MemberCell({
  member,
  dropdowns,
  label,
  unnamed,
  viewProfileLabel,
  loginPhoneLabel,
  inactiveBadge,
  inactiveProfileNote,
}: {
  member: AdminMemberSummary;
  dropdowns: DropdownMap;
  label: string;
  unnamed: string;
  viewProfileLabel: string;
  loginPhoneLabel: string;
  inactiveBadge: string;
  inactiveProfileNote: string;
}) {
  const name = display(member.fullName) || unnamed;
  const districtLabel = resolveMemberDistrict(member.currentDistrict, dropdowns);
  const inactive = member.isActive === false;

  return (
    <div>
      <p className="text-[10px] font-bold uppercase tracking-wide text-zinc-500">
        {label}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <p className="font-semibold text-zinc-900">{name}</p>
        {inactive ? (
          <span className="rounded-full bg-zinc-800 px-2 py-0.5 text-[10px] font-semibold text-white">
            {inactiveBadge}
          </span>
        ) : null}
      </div>
      {member.profileCode ? (
        <p className="text-xs text-zinc-600">ID: {member.profileCode}</p>
      ) : null}
      <p className="text-xs font-medium text-zinc-700">
        {loginPhoneLabel}: {display(member.phone)}
      </p>
      {districtLabel ? (
        <p className="text-xs text-zinc-500">{districtLabel}</p>
      ) : null}
      {inactive ? (
        <p className="mt-1 text-xs font-medium text-zinc-600">
          {inactiveProfileNote}
        </p>
      ) : member.profileId ? (
        <Link
          href={`/admin?tab=profiles&profileId=${encodeURIComponent(member.profileId)}`}
          className="mt-1 inline-block text-xs font-medium text-rose-800 hover:underline"
        >
          {viewProfileLabel}
        </Link>
      ) : null}
    </div>
  );
}

function InterestBadge({
  leg,
  noneLabel,
  statusLabel,
  sentOn,
}: {
  leg: AdminInterestLeg | null;
  noneLabel: string;
  statusLabel: (status: AdminInterestLeg["status"]) => string;
  sentOn: (date: string) => string;
}) {
  if (!leg) {
    return (
      <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-xs font-medium text-zinc-600">
        {noneLabel}
      </span>
    );
  }

  return (
    <div className="space-y-1">
      <span
        className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ${interestStatusClass(leg.status)}`}
      >
        {statusLabel(leg.status)}
      </span>
      <p className="text-[11px] text-zinc-500">{sentOn(leg.createdAt)}</p>
    </div>
  );
}

export function AdminInterestsPanel({ onError }: AdminInterestsPanelProps) {
  const t = useTranslations("admin.interests");
  const tp = useTranslations("privacy");
  const tc = useTranslations("common");

  const [items, setItems] = useState<AdminRelationshipRow[]>([]);
  const [summary, setSummary] = useState({
    level0: 0,
    level1: 0,
    level2: 0,
    level3: 0,
    pending: 0,
    declined: 0,
    pendingUpgrade: 0,
    ended: 0,
  });
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<AdminInterestFilter>("all");
  const [includeInactive, setIncludeInactive] = useState(false);
  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [comparePair, setComparePair] = useState<{
    memberA: AdminMemberSummary;
    memberB: AdminMemberSummary;
  } | null>(null);
  const dropdowns = useMemberDropdowns();

  const loadList = useCallback(async () => {
    const token = localStorage.getItem(AUTH_TOKEN_KEY);
    if (!token) return;

    setLoading(true);
    onError(null);
    try {
      const data = await listAdminInterests(token, {
        page,
        limit: 25,
        q: appliedSearch || undefined,
        filter,
        includeInactive,
      });
      setItems(data.items);
      setTotal(data.total);
      setSummary(data.summary);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to load interests");
    } finally {
      setLoading(false);
    }
  }, [appliedSearch, filter, includeInactive, onError, page]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const totalPages = Math.max(1, Math.ceil(total / 25));

  function applyFilter(next: AdminInterestFilter) {
    setFilter((current) => (current === next && next !== "all" ? "all" : next));
    setPage(1);
  }

  function formatDate(iso: string) {
    try {
      return new Date(iso).toLocaleString();
    } catch {
      return iso;
    }
  }

  return (
    <section className="rounded-2xl border border-zinc-300 bg-white p-4 shadow-md sm:p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-zinc-900">{t("title")}</h2>
          <p className="text-sm text-zinc-600">{t("hint")}</p>
        </div>
        <span className="rounded-full bg-zinc-100 px-3 py-1 text-xs font-semibold text-zinc-700">
          {t("count", { count: total })}
        </span>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {([0, 1, 2, 3] as const).map((level) => {
          const filterKey = `level${level}` as AdminInterestFilter;
          const active = filter === filterKey;
          return (
            <button
              key={level}
              type="button"
              onClick={() => applyFilter(filterKey)}
              aria-pressed={active}
              title={t("summary.clickToFilter")}
              className={`rounded-xl border px-3 py-2 text-left transition ${
                active
                  ? "border-rose-700 bg-rose-50 ring-2 ring-rose-200"
                  : "border-zinc-200 bg-zinc-50 hover:border-zinc-300 hover:bg-white"
              }`}
            >
              <p className="text-[10px] font-bold uppercase tracking-wide text-zinc-500">
                {t("summary.levelTitle", { level })}
              </p>
              <p className="text-lg font-bold text-zinc-900">
                {summary[`level${level}` as keyof typeof summary]}
              </p>
              <p className="text-xs text-zinc-600">
                {t("summary.levelLabel", {
                  level,
                  label: tp(String(level)),
                })}
              </p>
            </button>
          );
        })}
      </div>

      <div className="mt-3 flex flex-wrap gap-2 text-xs text-zinc-600">
        <button
          type="button"
          onClick={() => applyFilter("pending")}
          aria-pressed={filter === "pending"}
          className={`rounded-full px-2 py-1 font-medium transition ${
            filter === "pending"
              ? "bg-amber-200 text-amber-950 ring-2 ring-amber-400"
              : "bg-amber-100 text-amber-900 hover:bg-amber-200"
          }`}
        >
          {t("summary.pending", { count: summary.pending })}
        </button>
        <button
          type="button"
          onClick={() => applyFilter("declined")}
          aria-pressed={filter === "declined"}
          className={`rounded-full px-2 py-1 font-medium transition ${
            filter === "declined"
              ? "bg-red-200 text-red-950 ring-2 ring-red-400"
              : "bg-red-100 text-red-800 hover:bg-red-200"
          }`}
        >
          {t("summary.declined", { count: summary.declined })}
        </button>
        <button
          type="button"
          onClick={() => applyFilter("pending_upgrade")}
          aria-pressed={filter === "pending_upgrade"}
          className={`rounded-full px-2 py-1 font-medium transition ${
            filter === "pending_upgrade"
              ? "bg-blue-200 text-blue-950 ring-2 ring-blue-400"
              : "bg-blue-100 text-blue-900 hover:bg-blue-200"
          }`}
        >
          {t("summary.pendingUpgrade", { count: summary.pendingUpgrade })}
        </button>
        <button
          type="button"
          onClick={() => applyFilter("ended")}
          aria-pressed={filter === "ended"}
          className={`rounded-full px-2 py-1 font-medium transition ${
            filter === "ended"
              ? "bg-zinc-300 text-zinc-950 ring-2 ring-zinc-500"
              : "bg-zinc-200 text-zinc-800 hover:bg-zinc-300"
          }`}
        >
          {t("summary.ended", { count: summary.ended })}
        </button>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        {(["all", "pending", "connected", "declined", "ended"] as const).map(
          (value) => (
            <button
              key={value}
              type="button"
              onClick={() => applyFilter(value)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                filter === value
                  ? "bg-zinc-900 text-white"
                  : "border border-zinc-300 text-zinc-700 hover:bg-zinc-50"
              }`}
            >
              {t(`filters.${value}`)}
            </button>
          ),
        )}
        {filter.startsWith("level") || filter === "pending_upgrade" ? (
          <span className="rounded-lg bg-rose-100 px-3 py-1.5 text-xs font-semibold text-rose-900">
            {t(`filters.${filter}`)}
          </span>
        ) : null}
      </div>

      <form
        className="mt-4 flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setPage(1);
          setAppliedSearch(search.trim());
        }}
      >
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t("searchPlaceholder")}
          className="field-input min-w-[220px] flex-1"
        />
        <button
          type="submit"
          className="rounded-lg bg-rose-700 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-800"
        >
          {t("search")}
        </button>
      </form>

      <label className="mt-3 flex cursor-pointer items-center gap-2 text-sm text-zinc-700">
        <input
          type="checkbox"
          checked={includeInactive}
          onChange={(e) => {
            setIncludeInactive(e.target.checked);
            setPage(1);
          }}
          className="h-4 w-4 rounded border-zinc-300 text-rose-700 focus:ring-rose-600"
        />
        <span>{t("includeInactive")}</span>
      </label>

      {loading ? (
        <p className="mt-6 text-sm text-zinc-600">{tc("loading")}</p>
      ) : items.length === 0 ? (
        <p className="mt-6 text-sm text-zinc-600">{t("empty")}</p>
      ) : (
        <ul className="mt-6 space-y-4">
          {items.map((row) => (
            <li
              key={`${row.memberA.userId}:${row.memberB.userId}`}
              className="rounded-xl border border-zinc-200 p-4"
            >
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-zinc-900 px-2 py-0.5 text-[10px] font-bold uppercase text-white">
                  {t("relationshipLevel", {
                    level: row.relationshipLevel,
                    label: tp(String(row.relationshipLevel)),
                  })}
                </span>
                {row.hasInactiveMember ? (
                  <span className="rounded-full bg-zinc-800 px-2 py-0.5 text-[10px] font-semibold text-white">
                    {t("inactivePairBadge")}
                  </span>
                ) : null}
                {row.connection?.endedAt ? (
                  <span className="rounded-full bg-zinc-200 px-2 py-0.5 text-[10px] font-semibold text-zinc-800">
                    {t("connectionEndedBadge")}
                  </span>
                ) : !row.connection ? (
                  <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-900">
                    {t("level0InterestOnly")}
                  </span>
                ) : null}
              </div>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <MemberCell
                  member={row.memberA}
                  dropdowns={dropdowns}
                  label={t("memberA")}
                  unnamed={t("unnamed")}
                  viewProfileLabel={t("viewProfile")}
                  loginPhoneLabel={t("loginPhoneLabel")}
                  inactiveBadge={t("inactiveBadge")}
                  inactiveProfileNote={t("inactiveProfileNote")}
                />
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wide text-zinc-500">
                    {t("interestAtoB")}
                  </p>
                  <InterestBadge
                    leg={row.interestAtoB}
                    noneLabel={t("noInterest")}
                    statusLabel={(status) => t(`status.${status}`)}
                    sentOn={(date) => t("sentOn", { date: formatDate(date) })}
                  />
                </div>
                <MemberCell
                  member={row.memberB}
                  dropdowns={dropdowns}
                  label={t("memberB")}
                  unnamed={t("unnamed")}
                  viewProfileLabel={t("viewProfile")}
                  loginPhoneLabel={t("loginPhoneLabel")}
                  inactiveBadge={t("inactiveBadge")}
                  inactiveProfileNote={t("inactiveProfileNote")}
                />
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wide text-zinc-500">
                    {t("interestBtoA")}
                  </p>
                  <InterestBadge
                    leg={row.interestBtoA}
                    noneLabel={t("noInterest")}
                    statusLabel={(status) => t(`status.${status}`)}
                    sentOn={(date) => t("sentOn", { date: formatDate(date) })}
                  />
                </div>
              </div>

              {row.connection?.endedAt ? (
                <div className="mt-4 rounded-lg bg-zinc-100 px-3 py-2 text-sm text-zinc-800">
                  <p className="font-semibold text-zinc-900">
                    {t("connectionEnded")}
                  </p>
                  <p className="mt-1 text-xs text-zinc-600">
                    {t("endedOn", {
                      date: formatDate(row.connection.endedAt),
                    })}
                  </p>
                </div>
              ) : row.connection ? (
                <div className="mt-4 rounded-lg bg-rose-50 px-3 py-2 text-sm text-zinc-800">
                  <p className="font-semibold text-zinc-900">{t("connected")}</p>
                  <p className="mt-1">
                    {t("privacyLevel", {
                      level: row.connection.privacyLevel,
                      label: tp(String(row.connection.privacyLevel)),
                    })}
                  </p>
                  {row.connection.pendingUpgradeLevel != null ? (
                    <p className="mt-1 text-xs text-amber-900">
                      {t("pendingUpgrade", {
                        level: row.connection.pendingUpgradeLevel,
                        label: tp(String(row.connection.pendingUpgradeLevel)),
                        name:
                          row.connection.pendingUpgradeByName ??
                          t("unknownMember"),
                      })}
                    </p>
                  ) : null}
                </div>
              ) : (
                <p className="mt-3 text-xs text-zinc-500">{t("notConnected")}</p>
              )}

              {canComparePair(row) ? (
                <div className="mt-4">
                  <button
                    type="button"
                    onClick={() =>
                      setComparePair({
                        memberA: row.memberA,
                        memberB: row.memberB,
                      })
                    }
                    className="rounded-lg bg-sky-800 px-3 py-2 text-xs font-semibold text-white hover:bg-sky-900"
                  >
                    {t("compareProfiles")}
                  </button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      {comparePair?.memberA.profileId && comparePair.memberB.profileId ? (
        <AdminPairBiodataCompareModal
          open
          memberA={{
            profileId: comparePair.memberA.profileId,
            label: t("memberA"),
            fallbackName: display(comparePair.memberA.fullName) || t("unnamed"),
          }}
          memberB={{
            profileId: comparePair.memberB.profileId,
            label: t("memberB"),
            fallbackName: display(comparePair.memberB.fullName) || t("unnamed"),
          }}
          dropdowns={dropdowns}
          onClose={() => setComparePair(null)}
          onError={onError}
        />
      ) : null}

      {totalPages > 1 ? (
        <div className="mt-4 flex items-center justify-between gap-3">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="rounded-lg border border-zinc-300 px-3 py-1.5 text-sm font-medium text-zinc-700 disabled:opacity-50"
          >
            {t("prevPage")}
          </button>
          <span className="text-xs text-zinc-600">
            {t("pageOf", { page, total: totalPages })}
          </span>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => setPage((p) => p + 1)}
            className="rounded-lg border border-zinc-300 px-3 py-1.5 text-sm font-medium text-zinc-700 disabled:opacity-50"
          >
            {t("nextPage")}
          </button>
        </div>
      ) : null}
    </section>
  );
}
