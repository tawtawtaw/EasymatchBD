import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { Noto_Sans_Bengali } from "next/font/google";
import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import {
  marketingBannerLabel,
  marketingBannerMessage,
} from "@easymatch/shared";
import { routing, type Locale } from "@/i18n/routing";
import { FeatureCommandPaletteProvider } from "@/components/FeatureCommandPalette";
import { AuthSessionProvider } from "@/components/AuthSessionProvider";
import { StaffAlertsProvider } from "@/components/StaffAlertsProvider";
import { MemberAlertsProvider } from "@/components/MemberAlertsProvider";
import { SiteHeader } from "@/components/SiteHeader";
import { SiteFooter } from "@/components/SiteFooter";
import { MarketingBannerBar } from "@/components/MarketingBannerBar";
import { VideoCallAlertsBanner } from "@/components/VideoCallAlertsBanner";
import { ConnectionEndedAlertsBanner } from "@/components/ConnectionEndedAlertsBanner";
import { GlobalCallSessionProvider } from "@/components/GlobalCallSessionProvider";
import { CallRuntimeUi } from "@/components/CallRuntimeUi";
import { ChunkLoadRecovery } from "@/components/ChunkLoadRecovery";
import { IntlContextRecovery } from "@/components/IntlContextRecovery";
import { WhatsAppSupport } from "@/components/WhatsAppSupport";
import { LocaleShell } from "@/components/LocaleShell";
import { DocumentLocale } from "@/components/DocumentLocale";
import { fetchPublicMarketingBanner } from "@/lib/marketing-banner";
import { headers } from "next/headers";
import { localeSeoMetadata } from "@/lib/seo";
import { SITE_URL } from "@/lib/site-url";

const geistSans = Geist({
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
});

const notoBengali = Noto_Sans_Bengali({
  subsets: ["bengali"],
  weight: ["400", "500", "600", "700"],
});

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "metadata" });
  const pathname = (await headers()).get("x-pathname")?.trim();

  // Default / private-route fallback. Public pages set absolute titles via
  // `generatePublicMetadata`.
  if (!pathname) {
    return {
      metadataBase: new URL(SITE_URL),
      title: t("title"),
      description: t("description"),
    };
  }

  return localeSeoMetadata({
    locale,
    pathname,
    title: t("title"),
    description: t("description"),
  });
}

export default async function LocaleLayout({
  children,
  params,
}: Readonly<{
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}>) {
  const { locale } = await params;

  if (!routing.locales.includes(locale as Locale)) {
    notFound();
  }

  setRequestLocale(locale);
  const [messages, banner, tBanner] = await Promise.all([
    getMessages(),
    fetchPublicMarketingBanner(),
    getTranslations("marketingBanner"),
  ]);

  const bodyFont =
    locale === "bn" ? notoBengali.className : geistSans.className;

  return (
    <div
      lang={locale}
      className={`${bodyFont} ${geistMono.variable} min-h-dvh bg-white text-zinc-950 antialiased`}
    >
      <DocumentLocale locale={locale} />
      <ChunkLoadRecovery />
      <NextIntlClientProvider locale={locale} messages={messages}>
        <IntlContextRecovery>
          <AuthSessionProvider>
            <StaffAlertsProvider>
              <MemberAlertsProvider>
                <GlobalCallSessionProvider>
                  <FeatureCommandPaletteProvider>
                    <CallRuntimeUi />
                    <LocaleShell
                      header={
                        <>
                          {banner ? (
                            <MarketingBannerBar
                              message={marketingBannerMessage(banner, locale)}
                              label={marketingBannerLabel(banner, locale)}
                              href={banner.href}
                              learnMore={tBanner("learnMore")}
                            />
                          ) : null}
                          <SiteHeader />
                          <ConnectionEndedAlertsBanner />
                          <VideoCallAlertsBanner variant="global" />
                        </>
                      }
                      footer={<SiteFooter />}
                      widgets={<WhatsAppSupport />}
                    >
                      {children}
                    </LocaleShell>
                  </FeatureCommandPaletteProvider>
                </GlobalCallSessionProvider>
              </MemberAlertsProvider>
            </StaffAlertsProvider>
          </AuthSessionProvider>
        </IntlContextRecovery>
      </NextIntlClientProvider>
    </div>
  );
}
