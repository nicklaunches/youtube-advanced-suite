"use client";

import { DownloadIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { type CsvCell, type CsvColumn, type CsvRows, toCsv, toCsvTable } from "@/lib/csv";

/** Saves a CSV file built in the page; nothing is sent anywhere. */
function downloadCsv(filename: string, header: string[], rows: CsvCell[][]): void {
  const blob = new Blob([`﻿${toCsv(header, rows)}`], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename.replace(/[^\w.-]+/g, "-");
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export interface CsvButtonProps {
  /** File name; ".csv" is added when missing. */
  filename: string;
  /** The rows, or a function that builds them when the button is pressed. */
  rows: CsvRows | (() => CsvRows);
  /**
   * For object rows: the keys to export, in order, as plain keys or `{ key, label }` (defaults to the first row's
   * keys). For array rows: the header labels.
   */
  columns?: CsvColumn[];
  label?: string;
  /** Defaults to true when `rows` is an empty array. */
  disabled?: boolean;
  className?: string;
}

/** Saves a CSV file built in the page through `lib/csv.ts`; nothing is sent anywhere. */
export function CsvButton({ filename, rows, columns, label = "Download CSV", disabled, className }: CsvButtonProps) {
  const off = disabled ?? (Array.isArray(rows) && rows.length === 0);
  const save = () => {
    const { header, body } = toCsvTable(typeof rows === "function" ? rows() : rows, columns);
    downloadCsv(filename.toLowerCase().endsWith(".csv") ? filename : `${filename}.csv`, header, body);
  };
  return (
    <Button type="button" variant="outline" onClick={save} disabled={off} className={className}>
      <DownloadIcon aria-hidden="true" />
      {label}
    </Button>
  );
}
