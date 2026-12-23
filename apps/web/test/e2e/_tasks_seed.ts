// Temporary, never merged.
export const inDays = (days: number) => {
  const date = new Date();
  date.setDate(date.getDate() + days);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
};
export const SEED = {
  folders: ['Work', 'Projects', 'Projects/Garden'],
  notes: [
    { title: 'Errands', markdown: `# Saturday\n\n- [ ] Buy coffee 📅 ${inDays(0)}\n- [ ] Post the parcel 📅 ${inDays(-2)}\n- [ ] Return the library books\n- [x] Pay the window cleaner 📅 ${inDays(-6)}\n` },
    { title: 'Garden Plan', folder: 'Projects/Garden', markdown: `## Spring\n\n- [ ] Renew the [[Allotment]] lease 📅 ${inDays(1)}\n- [ ] Order seeds from the catalogue that came in the post last week, before the early varieties sell out 📅 ${inDays(4)}\n- [ ] Mend the gate\n- [ ] A **bold** task with \`code 📅 2020-01-01\` in it\n\n1. ☐ ★ Turn the compost 📅 ${inDays(12)}\n` },
    { title: 'Allotment', folder: 'Projects/Garden', markdown: `- [ ] Pay the rent [due:: ${inDays(30)}]\n- [ ] Lift the potatoes 📅 2027-08-14\n` },
    { title: 'Sprint Plan', folder: 'Work', markdown: `# Launch\n\n- [ ] Ship relay links\n- [x] Update docs 📅 ${inDays(-1)}\n` },
  ],
};
