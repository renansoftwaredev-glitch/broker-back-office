// Grant writer Phase 4 Task 1 (spec §7.4; ruling T1-a): the grant_documents kind of the stored client package. It is in the database's
// list only, never in GRANT_DOC_KINDS (the upload form's list): a person never uploads a "package made here".
export const PLATFORM_EXPORT_KIND = "platform_export" as const;
