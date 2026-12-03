import Link from "next/link";

export default function ContentEditorLink({ handle }: { handle: string }) {
  return (
    <Link
      href={`/${handle}/admin/edit`}
      style={{
        fontSize: "0.85rem",
        color: "#8a6d2a",
        textDecoration: "underline",
        textUnderlineOffset: 2,
      }}
    >
      Edit this content &rarr;
    </Link>
  );
}
