import {
  BookOpen,
  Code,
  Database,
  FolderOpen,
  Users,
  type LucideIcon,
} from "lucide-react";
import { docsPath } from "../docs/paths";

/** One way to run explorEDA, shown on the landing page and the docs home. */
export type Workflow = {
  title: string;
  body: string;
  /** A command to copy, when the path starts with one. */
  command?: string;
  to: string;
  icon: LucideIcon;
};

export const WORKFLOWS: readonly Workflow[] = [
  {
    title: "Work in a project folder",
    body: "Analyses save as text files beside your data, ready to commit.",
    command: "npx exploreda",
    to: `${docsPath("project-folders")}#try-it-with-the-sample-project`,
    icon: FolderOpen,
  },
  {
    title: "Read from a database",
    body: "Copy tables from SQLite, DuckDB, PostgreSQL, MySQL, or SQL Server, and refresh them when you choose.",
    to: `${docsPath("database-sources")}#try-it-with-a-sample-database`,
    icon: Database,
  },
  {
    title: "Write a notebook",
    body: "Put live charts between paragraphs of Markdown.",
    to: `${docsPath("notebooks")}#try-it-with-the-sample-notebook`,
    icon: BookOpen,
  },
  {
    title: "Run a team server",
    body: "Colleagues sign in to explore analyses that stay on your server.",
    to: `${docsPath("team-server")}#try-it-with-sample-accounts`,
    icon: Users,
  },
  {
    title: "Embed it in React",
    body: "Pass your rows to a component and store the settings it returns.",
    command: "pnpm add exploreda",
    to: `${docsPath("developers")}#quick-start`,
    icon: Code,
  },
];
