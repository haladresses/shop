import { useLanguage } from "@/app/context/LanguageContext";

type DesignOption = { designNumber?: number | null; stock: number };

export default function DesignNumberPicker({ options, selected, onSelect }: {
  options: DesignOption[];
  selected?: number | null;
  onSelect: (number: number) => void;
}) {
  const { isArabic } = useLanguage();
  const label = isArabic ? "اختاري رقم التصميم" : "Select Design Number";
  const designs = options.filter((o): o is DesignOption & { designNumber: number } => o.designNumber != null)
    .sort((a, b) => a.designNumber - b.designNumber);

  return (
    <fieldset className="mb-5">
      <legend className="mb-2.5 font-medium text-dark">{label}</legend>
      <div className="flex flex-wrap gap-2" dir={isArabic ? "rtl" : "ltr"}>
        {designs.map(({ designNumber, stock }) => (
          <button key={designNumber} type="button" disabled={stock <= 0}
            aria-pressed={selected === designNumber}
            aria-label={isArabic ? `التصميم رقم ${designNumber}` : `Design ${designNumber}`}
            onClick={() => onSelect(designNumber)}
            className={`min-w-[44px] h-11 px-2 rounded-full border text-sm font-semibold transition-colors
              ${selected === designNumber ? "border-dark bg-dark text-white" : "border-gray-4 text-dark hover:border-dark"}
              disabled:opacity-40 disabled:line-through`}>
            {designNumber}
          </button>
        ))}
      </div>
      {selected != null && <p className="mt-2 text-sm text-dark-4">
        {isArabic ? "رقم التصميم المحدد" : "Selected design"}: {selected}
      </p>}
    </fieldset>
  );
}
