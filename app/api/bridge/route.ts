import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/app/lib/supabaseAdmin";
import { resend, FROM_EMAIL } from "@/app/lib/resend";
import { notifyBridgeInquiryEmail } from "@/app/lib/emails/notifyBridgeInquiry";

const VALID_RANGES = ["500-1000", "1000-5000", "5000+"];
const NOTIFY_EMAIL = "founder@canarycommons.org";

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { name, email, giftRange, message, referralCode } = body;

    // Validate required fields
    if (!name || typeof name !== "string" || name.trim().length < 1) {
      return NextResponse.json({ error: "Name is required." }, { status: 400 });
    }
    if (
      !email ||
      typeof email !== "string" ||
      !email.includes("@") ||
      !email.includes(".")
    ) {
      return NextResponse.json(
        { error: "A valid email is required." },
        { status: 400 }
      );
    }
    if (!giftRange || !VALID_RANGES.includes(giftRange)) {
      return NextResponse.json(
        { error: "Please select a gift range." },
        { status: 400 }
      );
    }

    const trimmedMessage =
      message && typeof message === "string" ? message.trim() || null : null;
    const trimmedReferralCode =
      typeof referralCode === "string" ? referralCode.trim() || null : null;

    // Resolve the referral code to a seeder now, at inquiry time — so
    // attribution survives even if the code is never looked up again
    // until the gift is actually received, possibly much later.
    let seederId: string | null = null;
    if (trimmedReferralCode) {
      const { data: seeder } = await supabaseAdmin
        .from("seeders")
        .select("id, active")
        .ilike("referral_code", trimmedReferralCode)
        .maybeSingle();
      if (seeder?.active) {
        seederId = seeder.id;
      }
    }

    // Save to database
    const { error: dbError } = await supabaseAdmin
      .from("bridge_inquiries")
      .insert({
        name: name.trim(),
        email: email.trim(),
        gift_range: giftRange,
        message: trimmedMessage,
        referral_code: trimmedReferralCode,
        seeder_id: seederId,
      });

    if (dbError) {
      console.error("bridge_inquiries insert error:", dbError.message);
      return NextResponse.json(
        { error: "Something went wrong. Please try again." },
        { status: 500 }
      );
    }

    // Send notification email to Ren
    try {
      const emailContent = notifyBridgeInquiryEmail({
        name: name.trim(),
        email: email.trim(),
        giftRange,
        message: trimmedMessage,
      });
      await resend.emails.send({
        from: FROM_EMAIL,
        to: NOTIFY_EMAIL,
        replyTo: email.trim(),
        subject: emailContent.subject,
        html: emailContent.html,
        text: emailContent.text,
      });
    } catch (emailErr) {
      // Non-blocking — inquiry is saved even if email fails
      console.error(
        "Bridge inquiry notification email failed:",
        emailErr instanceof Error ? emailErr.message : emailErr
      );
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error(
      "Bridge inquiry error:",
      err instanceof Error ? err.message : err
    );
    return NextResponse.json(
      { error: "Something went wrong. Please try again." },
      { status: 500 }
    );
  }
}
