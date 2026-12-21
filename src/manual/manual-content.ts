import answers from "./content/answers.md?raw";
import aiSkills from "./content/ai-skills.md?raw";
import backupAndTrash from "./content/backup-and-trash.md?raw";
import editorBasics from "./content/editor-basics.md?raw";
import formulas from "./content/formulas.md?raw";
import gettingStarted from "./content/getting-started.md?raw";
import imagesAndTables from "./content/images-and-tables.md?raw";
import overview from "./content/overview.md?raw";
import previewAndPdf from "./content/preview-and-pdf.md?raw";
import similarProblems from "./content/similar-problems.md?raw";
import savingAndHistory from "./content/saving-and-history.md?raw";
import troubleshooting from "./content/troubleshooting.md?raw";
import versionAndLicense from "./content/version-and-license.md?raw";
import worksheetList from "./content/worksheet-list.md?raw";
import type { ManualChapterSlug } from "./manual-manifest";
// 各章の識別子とビルド時に読み込んだMarkdown本文を対応付ける。
export const MANUAL_CONTENT = {
    overview,
    "getting-started": gettingStarted,
    "worksheet-list": worksheetList,
    "editor-basics": editorBasics,
    formulas,
    "images-and-tables": imagesAndTables,
    answers,
    "similar-problems": similarProblems,
    "preview-and-pdf": previewAndPdf,
    "saving-and-history": savingAndHistory,
    "backup-and-trash": backupAndTrash,
    "ai-skills": aiSkills,
    troubleshooting,
    "version-and-license": versionAndLicense,
} satisfies Record<ManualChapterSlug, string>;
