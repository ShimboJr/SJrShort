import { z } from "zod";

const hexColorSchema = z
  .string()
  .regex(/^#[0-9A-Fa-f]{6}$/, "Must be a 6-digit hex color");

export const qrStyleSchema = z
  .object({
    fgColor: hexColorSchema.optional(),
    bgColor: hexColorSchema.optional(),
    dotStyle: z
      .enum(["square", "dots", "rounded", "classy", "extra-rounded"])
      .optional(),
    cornerStyle: z.enum(["square", "dot", "extra-rounded"]).optional(),
    logoUrl: z.string().url().max(2048).optional(),
    logoDataUrl: z
      .string()
      .max(300_000, "Logo image is too large (max 200 KB).")
      .refine(
        (v) =>
          v.startsWith("data:image/png;base64,") ||
          v.startsWith("data:image/jpeg;base64,") ||
          v.startsWith("data:image/svg+xml;base64,"),
        "Logo must be PNG, JPEG, or SVG.",
      )
      .optional(),
    frameText: z.string().trim().max(40).optional(),
    size: z.number().int().min(128).max(2048).optional(),
    ecLevel: z.enum(["L", "M", "Q", "H"]).optional(),
  })
  .strict();

