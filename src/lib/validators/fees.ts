import { z } from "zod";
import { indianPhoneSchema } from "./phone";

export const logOfflinePaymentSchema = z.object({
  studentId: z.string().uuid("Select a student"),
  amount: z.coerce
    .number()
    .int("Amount must be a whole number")
    .min(1, "Amount must be at least ₹1"),
  source: z.enum(["cash", "upi_offline"], {
    message: "Pick a payment source",
  }),
  notes: z.string().max(500, "Notes are too long").optional().or(z.literal("")),
  forMonth: z
    .string()
    .regex(/^\d{4}-\d{2}$/, "Pick a valid month")
    .optional(),
  batchId: z.string().uuid("Select a valid batch").nullable().optional().or(z.literal("")),
  isPartial: z.boolean().optional(),
});

export type LogOfflinePaymentData = z.infer<typeof logOfflinePaymentSchema>;

export const createCustomPaymentLinkSchema = z.object({
  studentId: z.string().uuid("Select a valid student").nullable().optional().or(z.literal("")),
  studentName: z.string().min(2, "Enter student name").max(100),
  studentPhone: indianPhoneSchema,
  studentEmail: z.string().email("Enter a valid email").optional().or(z.literal("")),
  programmeId: z.string().uuid("Select a valid programme").nullable().optional().or(z.literal("")),
  batchId: z.string().uuid("Select a valid batch").nullable().optional().or(z.literal("")),
  standardFee: z.coerce.number().int().min(0).optional().nullable(),
  customAmount: z.coerce
    .number()
    .int("Amount must be a whole number")
    .min(1, "Payable amount must be at least ₹1")
    .max(500000, "Amount exceeds single transaction limit"),
  isPartial: z.boolean().default(false),
  forMonth: z
    .string()
    .regex(/^\d{4}-\d{2}$/, "Pick a valid month")
    .optional(),
  notes: z.string().max(500, "Notes are too long").optional().or(z.literal("")),
});

export type CreateCustomPaymentLinkData = z.infer<typeof createCustomPaymentLinkSchema>;
