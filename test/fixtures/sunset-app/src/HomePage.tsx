import { Button } from "@coditas-ai/sunset-ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogTitle,
  DialogTrigger,
} from "@coditas-ai/sunset-ui/dialog";
import { Page, PageHeader, Section } from "@coditas-ai/sunset-ui/page";

export function HomePage() {
  return (
    <Page>
      <PageHeader title="Projects" description="Everything your team is building." />
      <Section title="Actions">
        <p>Create a project to get started.</p>
        <Dialog>
          <DialogTrigger>New project</DialogTrigger>
          <DialogContent>
            <DialogTitle>New project</DialogTitle>
            <p>Name it and confirm.</p>
            <DialogFooter>
              <DialogClose>Cancel</DialogClose>
              <Button>Create</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </Section>
    </Page>
  );
}
