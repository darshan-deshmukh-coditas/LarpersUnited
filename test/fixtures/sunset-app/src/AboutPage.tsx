import { Page, PageHeader, Section } from "@coditas-ai/sunset-ui/page";

export function AboutPage() {
  return (
    <Page>
      <PageHeader title="About" description="What this app is for." />
      <Section title="Why">
        <p>A small sample page for the Sunset checks.</p>
      </Section>
    </Page>
  );
}
