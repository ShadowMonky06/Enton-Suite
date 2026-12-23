import React, { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, FileSpreadsheet, Upload } from 'lucide-react';
import { Modal } from '../../components/ui/Modal';
import { apiClient } from '../../lib/apiClient';
import { LeadSource } from '../../types/api';

interface ParsedRow {
  first_name: string;
  last_name: string;
  phone: string | null;
  email: string | null;
  interest: string | null;
  city: string | null;
  instagram_handle: string | null;
  source: LeadSource;
}

const VALID_SOURCES = new Set<string>([
  'META',
  'GOOGLE',
  'TIKTOK',
  'WEB',
  'WHATSAPP',
  'LINKEDIN',
  'REFERRAL',
  'OUTBOUND',
  'MANUAL',
]);

function splitCsvLine(line: string, delimiter: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function parseCsvContacts(text: string): ParsedRow[] {
  const clean = text.replace(/^\uFEFF/, '').trim();
  const lines = clean.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];

  const delimiter = lines[0].includes(';') && !lines[0].includes(',') ? ';' : ',';
  const headers = splitCsvLine(lines[0], delimiter).map((h) =>
    h
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
  );

  const findCol = (aliases: string[]) =>
    headers.findIndex((h) => aliases.some((a) => h.includes(a)));

  const idxName = findCol(['first_name', 'nombre', 'name', 'cliente']);
  const idxLast = findCol(['last_name', 'apellido']);
  const idxPhone = findCol(['phone', 'telefono', 'whatsapp', 'celular', 'movil']);
  const idxEmail = findCol(['email', 'correo', 'mail']);
  const idxInterest = findCol(['interest', 'interes', 'producto', 'servicio']);
  const idxCity = findCol(['city', 'ciudad']);
  const idxIg = findCol(['instagram', 'ig']);
  const idxSource = findCol(['source', 'origen', 'canal']);

  const rows: ParsedRow[] = [];
  for (let i = 1; i < Math.min(lines.length, 501); i++) {
    const cols = splitCsvLine(lines[i], delimiter);
    const rawName = (idxName >= 0 ? cols[idxName] : cols[0]) || '';
    if (!rawName.trim()) continue;

    let firstName = rawName.trim();
    let lastName = idxLast >= 0 ? (cols[idxLast] || '').trim() : '';
    if (!lastName && firstName.includes(' ')) {
      const [first, ...rest] = firstName.split(/\s+/);
      firstName = first;
      lastName = rest.join(' ');
    }

    const rawSrc = (idxSource >= 0 ? cols[idxSource] : '')?.toUpperCase() || '';
    const source: LeadSource = VALID_SOURCES.has(rawSrc)
      ? (rawSrc as LeadSource)
      : 'MANUAL';

    rows.push({
      first_name: firstName,
      last_name: lastName,
      phone: idxPhone >= 0 && cols[idxPhone] ? cols[idxPhone] : null,
      email: idxEmail >= 0 && cols[idxEmail] ? cols[idxEmail] : null,
      interest: idxInterest >= 0 && cols[idxInterest] ? cols[idxInterest] : null,
      city: idxCity >= 0 && cols[idxCity] ? cols[idxCity] : null,
      instagram_handle: idxIg >= 0 && cols[idxIg] ? cols[idxIg] : null,
      source,
    });
  }

  return rows;
}

export const ImportContactsModal: React.FC<{
  open: boolean;
  onClose: () => void;
}> = ({ open, onClose }) => {
  const qc = useQueryClient();
  const [rows, setRows] = useState<ParsedRow[]>([]);
  const [fileName, setFileName] = useState<string | null>(null);
  const [useRoundRobin, setUseRoundRobin] = useState(true);
  const [result, setResult] = useState<{ created: number; skipped: number } | null>(
    null
  );

  const importMutation = useMutation({
    mutationFn: () =>
      apiClient.importContactsCsv({
        use_round_robin: useRoundRobin,
        rows,
      }),
    onSuccess: (res) => {
      setResult({ created: res.created, skipped: res.skipped });
      qc.invalidateQueries({ queryKey: ['contacts'] });
      qc.invalidateQueries({ queryKey: ['dashboard-summary'] });
    },
  });

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    setResult(null);
    const reader = new FileReader();
    reader.onload = () => {
      const parsed = parseCsvContacts(String(reader.result || ''));
      setRows(parsed);
    };
    reader.readAsText(file, 'utf-8');
  };

  const handleClose = () => {
    setRows([]);
    setFileName(null);
    setResult(null);
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title="Importar Contactos / Leads desde CSV"
      subtitle="Compatible con Excel (coma o punto y coma). Deduplica automáticamente por teléfono o correo (máx. 500 filas por lote)."
      size="lg"
    >
      <div className="space-y-4">
        <label className="flex flex-col items-center justify-center p-6 rounded-2xl border-2 border-dashed border-slate-700 bg-slate-950/60 hover:border-indigo-500 cursor-pointer transition-colors">
          <Upload className="h-6 w-6 text-indigo-400 mb-2" />
          <p className="text-xs font-medium text-slate-200">
            {fileName || 'Haz clic para seleccionar un archivo .csv'}
          </p>
          <p className="text-[11px] text-slate-500 mt-1">
            Columnas reconocidas: nombre, apellido, telefono/whatsapp, email, interes, ciudad, instagram, origen
          </p>
          <input
            type="file"
            accept=".csv,text/csv"
            onChange={handleFile}
            className="hidden"
          />
        </label>

        {rows.length > 0 && !result && (
          <>
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 text-emerald-400 font-medium">
                <FileSpreadsheet className="h-4 w-4" />
                {rows.length} contactos listos para importar
              </span>
              <label className="inline-flex items-center gap-2 text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={useRoundRobin}
                  onChange={(e) => setUseRoundRobin(e.target.checked)}
                  className="rounded border-slate-700 bg-slate-950"
                />
                Repartir entre asesores (Round-Robin)
              </label>
            </div>

            <div className="rounded-xl border border-slate-800 overflow-x-auto">
              <table className="w-full text-left text-[11px]">
                <thead className="bg-slate-950 text-slate-400 border-b border-slate-800">
                  <tr>
                    <th className="px-3 py-2">Nombre</th>
                    <th className="px-3 py-2">WhatsApp / Tel</th>
                    <th className="px-3 py-2">Correo</th>
                    <th className="px-3 py-2">Interés</th>
                    <th className="px-3 py-2">Origen</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 text-slate-200">
                  {rows.slice(0, 5).map((r, idx) => (
                    <tr key={idx}>
                      <td className="px-3 py-1.5">
                        {r.first_name} {r.last_name}
                      </td>
                      <td className="px-3 py-1.5">{r.phone || '—'}</td>
                      <td className="px-3 py-1.5">{r.email || '—'}</td>
                      <td className="px-3 py-1.5 truncate max-w-[160px]">
                        {r.interest || '—'}
                      </td>
                      <td className="px-3 py-1.5">{r.source}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        {result && (
          <div className="p-4 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-xs text-emerald-200 flex items-center gap-3">
            <CheckCircle2 className="h-5 w-5 text-emerald-400 shrink-0" />
            <div>
              <p className="font-semibold">Importación completada</p>
              <p className="mt-0.5 text-emerald-300/90">
                {result.created} contactos creados · {result.skipped} omitidos por estar duplicados.
              </p>
            </div>
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
          <button
            type="button"
            onClick={handleClose}
            className="px-4 py-2 rounded-xl text-xs text-slate-300 hover:bg-slate-800"
          >
            {result ? 'Cerrar' : 'Cancelar'}
          </button>
          {!result && (
            <button
              type="button"
              disabled={rows.length === 0 || importMutation.isPending}
              onClick={() => importMutation.mutate()}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white disabled:opacity-50"
            >
              {importMutation.isPending
                ? 'Importando...'
                : `Importar ${rows.length} contactos`}
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
};

