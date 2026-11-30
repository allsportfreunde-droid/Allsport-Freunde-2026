"use client";

import { useEffect, useState, type KeyboardEvent } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import RegistrationTable from "@/components/admin/RegistrationTable";
import PersonsTable from "@/components/admin/PersonsTable";
import EventFinancePanel from "@/components/admin/EventFinancePanel";
import { ArrowLeft, Loader2, QrCode, LayoutDashboard, Users, ClipboardList, Wallet } from "lucide-react";
import { cn } from "@/lib/utils";
import type { EventWithRegistrations } from "@/lib/types";

const categoryLabels: Record<string, string> = {
  fussball: "Fußball",
  fitness: "Fitness",
  schwimmen: "Schwimmen",
};

const tabs = [
  { id: "anmeldungen", label: "Anmeldungen", Icon: ClipboardList, Panel: RegistrationTable },
  { id: "personen", label: "Personen", Icon: Users, Panel: PersonsTable },
  { id: "finanzen", label: "Finanzen", Icon: Wallet, Panel: EventFinancePanel },
] as const;

export default function EventRegistrationsPage() {
  const params = useParams();
  const eventId = Number(params.id);
  return <EventRegistrations key={eventId} eventId={eventId} />;
}

function moveTabFocus(event: KeyboardEvent<HTMLButtonElement>, index: number) {
  const offsets: Record<string, number> = {
    ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: tabs.length - 1,
  };
  const target = offsets[event.key];
  if (typeof target !== "number") return;
  event.preventDefault();
  const next = tabs[(target + tabs.length) % tabs.length];
  document.getElementById(`registration-tab-${next.id}`)?.focus();
}

function EventRegistrations({ eventId }: { eventId: number }) {
  const [event, setEvent] = useState<EventWithRegistrations | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [activeTab, setActiveTab] = useState<(typeof tabs)[number]["id"]>("anmeldungen");

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/admin/events/${eventId}`, { signal: controller.signal })
      .then(async response => {
        if (response.status === 404) return null;
        if (!response.ok) throw new Error();
        return response.json();
      })
      .then(data => {
        if (!controller.signal.aborted) setEvent(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [eventId]);

  const formatDate = (d: string) =>
    new Date(d + "T00:00:00").toLocaleDateString("de-DE", {
      weekday: "long", day: "numeric", month: "long", year: "numeric",
    });

  if (loading) {
    return (
      <div role="status" className="flex justify-center py-20">
        <Loader2 aria-hidden="true" className="w-6 h-6 motion-safe:animate-spin text-green-600" />
        <span className="sr-only">Event wird geladen…</span>
      </div>
    );
  }

  if (!event) {
    return <p role="alert" className="text-center py-20 text-red-700">
      {error ? "Das Event konnte nicht geladen werden." : "Event nicht gefunden."}
    </p>;
  }

  const percentage = (event.current_participants / event.max_participants) * 100;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-3">
          <Link href="/admin/events" aria-label="Zurück zur Eventübersicht"
            className={buttonVariants({ variant: "ghost", size: "icon" })}>
            <ArrowLeft aria-hidden="true" className="w-4 h-4" />
          </Link>
          <div>
            <h1 className="text-2xl font-bold text-gray-900">Anmeldungen</h1>
            <p className="text-muted-foreground mt-1">{event.title}</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href={`/admin/events/${eventId}/dashboard`}
            className={buttonVariants({ variant: "outline", size: "sm" })}>
            <LayoutDashboard aria-hidden="true" className="w-4 h-4" />
            Check-In Dashboard
          </Link>
          <Link href={`/admin/events/${eventId}/scanner`}
            className={cn(buttonVariants({ size: "sm" }), "bg-green-700 hover:bg-green-800 text-white")}>
            <QrCode aria-hidden="true" className="w-4 h-4" />
            Scanner
          </Link>
        </div>
      </div>

      <Card>
        <CardContent className="p-6">
          <div className="flex flex-wrap gap-x-8 gap-y-2 text-sm">
            <div>
              <span className="text-muted-foreground">Kategorie: </span>
              <Badge variant={event.category as "fussball" | "fitness" | "schwimmen"}>
                {categoryLabels[event.category]}
              </Badge>
            </div>
            <div>
              <span className="text-muted-foreground">Datum: </span>
              <span className="font-medium">{formatDate(event.date)} um {event.time} Uhr</span>
            </div>
            <div>
              <span className="text-muted-foreground">Ort: </span>
              <span className="font-medium">{event.location}</span>
            </div>
          </div>
          <div className="mt-4">
            <div className="flex justify-between text-sm mb-1.5">
              <span className="text-muted-foreground">Auslastung (bestätigt)</span>
              <span className="font-medium">
                {event.current_participants} / {event.max_participants} Plätzen belegt
                {event.pending_participants ? ` (${event.pending_participants} ausstehend)` : ""}
              </span>
            </div>
            <Progress value={percentage} />
          </div>
        </CardContent>
      </Card>

      <div role="tablist" aria-label="Event-Anmeldungen" className="flex flex-wrap border-b border-gray-200">
        {tabs.map(({ id, label, Icon }, index) => (
          <button key={id} type="button" role="tab" id={`registration-tab-${id}`}
            aria-controls={`registration-panel-${id}`} aria-selected={activeTab === id}
            tabIndex={activeTab === id ? 0 : -1}
            onKeyDown={event => moveTabFocus(event, index)}
            onClick={() => setActiveTab(id)}
            className={`flex min-h-11 items-center gap-1.5 border-b-2 px-2.5 text-sm font-medium
              focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-green-700 sm:gap-2 sm:px-4 ${
              activeTab === id
                ? "border-green-600 text-green-700"
                : "border-transparent text-gray-600 hover:border-gray-300 hover:text-gray-900"
            }`}>
            <Icon aria-hidden="true" className="hidden size-4 min-[375px]:block" />
            {label}
          </button>
        ))}
      </div>

      {tabs.map(({ id, Panel }) => (
        <div key={id} role="tabpanel" id={`registration-panel-${id}`} aria-labelledby={`registration-tab-${id}`}
          hidden={activeTab !== id} tabIndex={0}
          className="rounded-md focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-green-700">
          {activeTab === id && <Panel eventId={eventId} />}
        </div>
      ))}
    </div>
  );
}
