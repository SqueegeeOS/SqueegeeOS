"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ROUTES } from "@/lib/navigation/config";
import { useRouter } from "next/navigation";
import { safeHqReturnPath } from "@/lib/admin/hq-return-path";
import { AdminCommandCenter } from "@/components/admin/admin-command-center";
import { AdminPinGate } from "@/components/admin/admin-pin-gate";
import { FounderOnboarding } from "@/components/admin/founder-onboarding";
import { HeadquartersImportDraftBanner } from "@/components/admin/headquarters-import-draft-banner";
import { HeadquartersSchemaSetup } from "@/components/admin/headquarters-schema-setup";
import { HeadquartersArrivalSequence } from "@/components/experience/headquarters-arrival-sequence";
import { AmbientStage } from "@/components/craft/ambient-stage";
import { GlassCard } from "@/components/craft/glass-card";
import { ShimmerBlock } from "@/components/motion/shimmer-block";
import { craftPrimaryButton } from "@/lib/craft/tokens";
import {
  importLocalHeadquartersDraft,
  syncHeadquartersProfile,
  type HeadquartersSyncResult,
} from "@/lib/admin/headquarters-profile-client";
import {
  isHeadquartersInitialized,
  type LegacyBaseline,
} from "@/lib/admin/legacy-baseline";
import type { MotionProfile } from "@/lib/motion/boot-sequence";
import {
  markHeadquartersBootComplete,
  shouldRunHeadquartersBoot,
} from "@/lib/motion/boot-sequence";

export function AdminExperience() {
  const router = useRouter();
  const [unlocked, setUnlocked] = useState(false);
  const [ready, setReady] = useState(false);
  const [legacyBaseline, setLegacyBaseline] =
    useState<LegacyBaseline | null>(null);
  const [onboardingComplete, setOnboardingComplete] = useState(false);
  const [syncResult, setSyncResult] = useState<HeadquartersSyncResult | null>(
    null,
  );
  const [importingDraft, setImportingDraft] = useState(false);
  const [showArrival, setShowArrival] = useState(false);
  const [hqMotionProfile, setHqMotionProfile] = useState<MotionProfile>("none");
  const [hqVisible, setHqVisible] = useState(false);

  const applySyncResult = useCallback((result: HeadquartersSyncResult) => {
    setLegacyBaseline(result.baseline);
    setOnboardingComplete(isHeadquartersInitialized(result.baseline));
    setSyncResult(result);
  }, []);

  const runCloudSync = useCallback(async () => {
    const result = await syncHeadquartersProfile();
    applySyncResult(result);
    return result;
  }, [applySyncResult]);

  const handleUnlock = useCallback(() => {
    const returnTo = new URLSearchParams(window.location.search).get("returnTo");
    setReady(false);
    setUnlocked(true);
    if (returnTo) router.replace(safeHqReturnPath(returnTo));
  }, [router]);

  useEffect(() => {
    if (!unlocked) {
      setReady(true);
      return;
    }

    setReady(false);
    void runCloudSync().finally(() => setReady(true));
  }, [runCloudSync, unlocked]);

  useEffect(() => {
    if (!ready || !onboardingComplete) return;
    const runArrival = shouldRunHeadquartersBoot();
    setShowArrival(runArrival);
    if (runArrival) {
      setHqVisible(false);
      setHqMotionProfile("settle");
    } else {
      setHqVisible(true);
      setHqMotionProfile("none");
    }
  }, [onboardingComplete, ready]);

  const handleOnboardingComplete = useCallback(
    (baseline: LegacyBaseline, sync?: HeadquartersSyncResult) => {
      setLegacyBaseline(baseline);
      setOnboardingComplete(isHeadquartersInitialized(baseline));
      if (sync) {
        setSyncResult(sync);
      }
    },
    [],
  );

  const handleImportDraft = useCallback(async () => {
    setImportingDraft(true);
    try {
      const result = await importLocalHeadquartersDraft();
      applySyncResult(result);
      if (isHeadquartersInitialized(result.baseline)) {
        setOnboardingComplete(true);
      }
    } finally {
      setImportingDraft(false);
    }
  }, [applySyncResult]);

  const handleArrivalComplete = useCallback(() => {
    markHeadquartersBootComplete();
    setShowArrival(false);
    setHqVisible(true);
    setHqMotionProfile("settle");
  }, []);

  if (!ready) {
    return (
      <AmbientStage className="flex min-h-[100svh] items-center justify-center px-6">
        <div className="relative mx-auto flex w-full max-w-md flex-col items-center justify-center">
          <ShimmerBlock className="h-3 w-32 rounded-full" />
          <ShimmerBlock className="mt-6 h-10 w-full rounded-2xl" />
          <ShimmerBlock className="mt-3 h-10 w-4/5 rounded-2xl" />
          <p className="sr-only">Loading Cloud Headquarters…</p>
        </div>
      </AmbientStage>
    );
  }

  if (!unlocked) {
    return <AdminPinGate onUnlock={handleUnlock} />;
  }

  if (syncResult?.readUnavailable) {
    return (
      <AmbientStage className="flex min-h-[100svh] items-center justify-center px-5">
        <div className="max-w-md text-center">
          <h1 className="font-serif text-3xl text-foreground">HQ Overview couldn’t load</h1>
          <p role="status" className="mt-3 text-sm text-muted">Your saved setup hasn’t been changed. Retry the connection or open Today to keep working.</p>
          <div className="mt-5 flex flex-wrap justify-center gap-3">
            <button type="button" className={craftPrimaryButton} onClick={() => {
              setReady(false);
              void runCloudSync().finally(() => setReady(true));
            }}>Retry Overview</button>
            <Link href={ROUTES.hqToday} className="inline-flex min-h-11 items-center rounded-full border border-border/60 px-5 text-sm">Open Today</Link>
          </div>
        </div>
      </AmbientStage>
    );
  }

  if (syncResult?.needsSchemaSetup) {
    return (
      <HeadquartersSchemaSetup
        warning={syncResult.warning}
        onReady={() => {
          setReady(false);
          void runCloudSync().finally(() => setReady(true));
        }}
      />
    );
  }

  if (!onboardingComplete) {
    if (syncResult?.pendingLocalImport && syncResult.localDraft) {
      return (
        <div className="flex min-h-[100svh] items-center justify-center px-5 py-16">
          <GlassCard tone="elevated" motion="materialize" padding="lg" className="max-w-xl text-center">
            <p className="text-[10px] uppercase tracking-[0.28em] text-accent">
              Cloud Headquarters
            </p>
            <h1 className="mt-4 font-serif text-3xl font-light text-foreground">
              Import your local founder archive
            </h1>
            <p className="mt-4 text-sm leading-[1.65] text-muted">
              This device has a founder archive that has not been saved to
              Supabase yet. Import it once so Noah and Dasan share the same
              Headquarters.
            </p>
            {syncResult.warning && (
              <p className="mt-4 text-sm text-amber-700">{syncResult.warning}</p>
            )}
            <button
              type="button"
              onClick={() => void handleImportDraft()}
              disabled={importingDraft}
              className={`mt-8 ${craftPrimaryButton} !text-[10px] !uppercase !tracking-[0.22em]`}
            >
              {importingDraft ? "Importing…" : "Import local draft to cloud"}
            </button>
          </GlassCard>
        </div>
      );
    }

    return <FounderOnboarding onComplete={handleOnboardingComplete} />;
  }

  return (
    <>
      {showArrival && (
        <HeadquartersArrivalSequence onComplete={handleArrivalComplete} />
      )}
      {syncResult?.pendingLocalImport && syncResult.localDraft && (
        <HeadquartersImportDraftBanner
          cloudBaseline={syncResult.baseline}
          localDraft={syncResult.localDraft}
          importing={importingDraft}
          onImport={() => void handleImportDraft()}
        />
      )}
      {hqVisible && (
        <AdminCommandCenter
          initialLegacyBaseline={legacyBaseline}
          headquartersSync={syncResult}
          motionProfile={hqMotionProfile}
        />
      )}
    </>
  );
}
