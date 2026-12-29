'use strict';

const {
  AlignmentType,
  BorderStyle,
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  TextRun,
} = require('docx');
const { getThemeById, normalizeProfile } = require('./cvEngine');

function hexNoHash(color) {
  const clean = String(color || '').replace(/^#/, '').trim();
  if (/^[0-9a-fA-F]{6}$/.test(clean)) return clean.toUpperCase();
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    return clean.split('').map((c) => c + c).join('').toUpperCase();
  }
  return '000000';
}

function formatDateRange(item) {
  if (item.date) return item.date;
  const s = item.start_date || '';
  const e = item.end_date || '';
  if (s && e) return `${s} – ${e}`;
  return s || e || '';
}

function sectionHeader(title, colorHex) {
  return new Paragraph({
    spacing: { before: 180, after: 60 },
    border: {
      bottom: {
        color: colorHex,
        space: 2,
        style: BorderStyle.SINGLE,
        size: 8,
      },
    },
    children: [
      new TextRun({
        text: title.toUpperCase(),
        bold: true,
        color: colorHex,
        size: 21,
      }),
    ],
  });
}

/**
 * Generates a real, single-column ATS-safe .docx buffer using the `docx` library.
 */
async function renderCvDocxBuffer(profileInput, design = {}) {
  const p = normalizeProfile(profileInput);
  const theme = getThemeById(design.theme);
  const colorHex = hexNoHash(design.accentColor || theme.defaultColor);
  const align = theme.headerAlign === 'center' ? AlignmentType.CENTER : AlignmentType.LEFT;

  const children = [
    new Paragraph({
      alignment: align,
      heading: HeadingLevel.TITLE,
      spacing: { after: 40 },
      children: [
        new TextRun({
          text: p.name || 'Candidate Name',
          bold: true,
          color: colorHex,
          size: 36,
        }),
      ],
    }),
  ];

  if (p.headline) {
    children.push(
      new Paragraph({
        alignment: align,
        spacing: { after: 40 },
        children: [new TextRun({ text: p.headline, bold: true, color: colorHex, size: 22 })],
      })
    );
  }

  const contact = [
    p.location,
    p.email,
    p.phone,
    p.website,
    ...p.social_links.map((s) => `${s.network}: ${s.username}`),
  ].filter(Boolean);
  if (contact.length) {
    children.push(
      new Paragraph({
        alignment: align,
        spacing: { after: 100 },
        children: [new TextRun({ text: contact.join('  |  '), color: '374151', size: 18 })],
      })
    );
  }

  const renderSection = {
    summary: () => {
      if (!p.summary) return;
      children.push(sectionHeader('Summary', colorHex));
      children.push(
        new Paragraph({
          spacing: { after: 80 },
          children: [new TextRun({ text: p.summary, size: 20 })],
        })
      );
    },
    skills: () => {
      if (!p.skills.length) return;
      children.push(sectionHeader('Skills', colorHex));
      for (const g of p.skills) {
        children.push(
          new Paragraph({
            spacing: { after: 40 },
            children: [
              new TextRun({ text: `${g.label}: `, bold: true, size: 20 }),
              new TextRun({ text: g.details, size: 20 }),
            ],
          })
        );
      }
    },
    experience: () => {
      if (!p.experience.length) return;
      children.push(sectionHeader('Experience', colorHex));
      for (const e of p.experience) {
        const meta = [e.location, formatDateRange(e)].filter(Boolean).join(' | ');
        children.push(
          new Paragraph({
            spacing: { before: 80, after: 20 },
            children: [
              new TextRun({ text: e.position, bold: true, size: 21 }),
              e.company ? new TextRun({ text: ` — ${e.company}`, size: 21 }) : new TextRun(''),
              meta ? new TextRun({ text: `   (${meta})`, italics: true, color: '4B5563', size: 18 }) : new TextRun(''),
            ],
          })
        );
        if (e.summary) {
          children.push(
            new Paragraph({
              spacing: { after: 20 },
              children: [new TextRun({ text: e.summary, italics: true, color: '374151', size: 19 })],
            })
          );
        }
        for (const h of e.highlights) {
          children.push(
            new Paragraph({
              bullet: { level: 0 },
              spacing: { after: 25 },
              children: [new TextRun({ text: h, size: 19 })],
            })
          );
        }
      }
    },
    projects: () => {
      if (!p.projects.length) return;
      children.push(sectionHeader('Projects', colorHex));
      for (const proj of p.projects) {
        const dt = formatDateRange(proj);
        children.push(
          new Paragraph({
            spacing: { before: 80, after: 20 },
            children: [
              new TextRun({ text: proj.name, bold: true, size: 20 }),
              proj.url ? new TextRun({ text: ` (${proj.url})`, color: colorHex, size: 18 }) : new TextRun(''),
              dt ? new TextRun({ text: `   ${dt}`, italics: true, color: '4B5563', size: 18 }) : new TextRun(''),
            ],
          })
        );
        if (proj.summary) {
          children.push(
            new Paragraph({
              spacing: { after: 20 },
              children: [new TextRun({ text: proj.summary, italics: true, color: '374151', size: 19 })],
            })
          );
        }
        for (const h of proj.highlights) {
          children.push(
            new Paragraph({
              bullet: { level: 0 },
              spacing: { after: 25 },
              children: [new TextRun({ text: h, size: 19 })],
            })
          );
        }
      }
    },
    education: () => {
      if (!p.education.length) return;
      children.push(sectionHeader('Education', colorHex));
      for (const edu of p.education) {
        const deg = [edu.degree, edu.area].filter(Boolean).join(' in ');
        const meta = [edu.location, formatDateRange(edu)].filter(Boolean).join(' | ');
        children.push(
          new Paragraph({
            spacing: { before: 60, after: 20 },
            children: [
              new TextRun({ text: edu.institution, bold: true, size: 20 }),
              deg ? new TextRun({ text: ` — ${deg}`, size: 20 }) : new TextRun(''),
              meta ? new TextRun({ text: `   (${meta})`, italics: true, color: '4B5563', size: 18 }) : new TextRun(''),
            ],
          })
        );
        for (const h of edu.highlights) {
          children.push(
            new Paragraph({
              bullet: { level: 0 },
              spacing: { after: 20 },
              children: [new TextRun({ text: h, size: 19 })],
            })
          );
        }
      }
    },
    certifications: () => {
      if (!p.certifications.length) return;
      children.push(sectionHeader('Certifications', colorHex));
      for (const c of p.certifications) {
        children.push(
          new Paragraph({
            bullet: { level: 0 },
            spacing: { after: 20 },
            children: [new TextRun({ text: c, size: 19 })],
          })
        );
      }
    },
    custom_sections: () => {
      for (const cs of p.custom_sections) {
        children.push(sectionHeader(cs.title, colorHex));
        for (const item of cs.items) {
          children.push(
            new Paragraph({
              bullet: { level: 0 },
              spacing: { after: 20 },
              children: [new TextRun({ text: item, size: 19 })],
            })
          );
        }
      }
    },
  };

  for (const key of p.section_order) {
    if (renderSection[key]) renderSection[key]();
  }
  if (!p.section_order.includes('custom_sections') && p.custom_sections.length) {
    renderSection.custom_sections();
  }

  const doc = new Document({
    creator: 'HireOS CV Studio',
    title: `${p.name || 'Candidate'} CV`,
    sections: [
      {
        properties: {
          page: {
            size: design.pageSize === 'a4'
              ? { width: 11906, height: 16838 }
              : { width: 12240, height: 15840 },
            margin: { top: 720, right: 720, bottom: 720, left: 720 },
          },
        },
        children,
      },
    ],
  });

  return Packer.toBuffer(doc);
}

module.exports = { renderCvDocxBuffer };
