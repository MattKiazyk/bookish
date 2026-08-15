import Image from "next/image";

import {
  safeSiteReturnTo,
  siteAuthIsConfigured,
} from "@/lib/site-auth";
import bookishBirdLogo from "@/public/bookishbirdco-logo.png";

import { PasswordGateForm } from "./PasswordGateForm";
import styles from "./unlock.module.css";

export const dynamic = "force-dynamic";

interface UnlockPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function firstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function UnlockPage({ searchParams }: UnlockPageProps) {
  const resolvedSearchParams = await searchParams;
  const returnTo = safeSiteReturnTo(
    firstValue(resolvedSearchParams.returnTo),
  );
  const invalidPassword =
    firstValue(resolvedSearchParams.error) === "invalid-password";
  const siteAccessConfigured = siteAuthIsConfigured();

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <Image
          alt="The Bookish Bird Co."
          className={styles.logo}
          priority
          src={bookishBirdLogo}
          unoptimized
        />
        <span className={styles.headerNote}>Private order workspace</span>
      </header>

      <div className={styles.content}>
        <section className={styles.intro} aria-labelledby="unlock-intro-heading">
          <span className={styles.eyebrow}>BookishBirdCo workspace</span>
          <h1 id="unlock-intro-heading">Your orders, kept close.</h1>
          <p>
            Faire orders and production details come together in one calm,
            private place.
          </p>
          <div className={styles.detail} aria-hidden="true">
            <span>Orders</span>
            <i />
            <span>Products</span>
            <i />
            <span>Config</span>
          </div>
        </section>

        <section
          aria-labelledby="unlock-heading"
          className={styles.gateCard}
        >
          <div className={styles.cardDecoration} aria-hidden="true">
            B
          </div>
          <div className={styles.cardContent}>
            <span className={styles.cardKicker}>Private access</span>
            <h2 id="unlock-heading">
              {siteAccessConfigured
                ? "Open the workspace."
                : "This workspace is not ready yet."}
            </h2>
            <p className={styles.cardIntro}>
              {siteAccessConfigured
                ? "Enter the shared password to continue."
                : "Site access has not been configured. Ask the site owner to finish setup before trying again."}
            </p>

            {siteAccessConfigured ? (
              <PasswordGateForm
                invalidPassword={invalidPassword}
                returnTo={returnTo}
              />
            ) : (
              <div className={styles.configurationNotice} role="status">
                <strong>Access unavailable</strong>
                <span>No password can be accepted until setup is complete.</span>
              </div>
            )}
          </div>
        </section>
      </div>

      <footer className={styles.footer}>
        <span aria-hidden="true">●</span>
        Protected BookishBirdCo workspace
      </footer>
    </main>
  );
}
