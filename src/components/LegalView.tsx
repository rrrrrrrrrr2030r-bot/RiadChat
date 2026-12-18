import React from 'react';
import { X } from 'lucide-react';
import { useFocusTrap } from '../hooks/useFocusTrap';

export type LegalDocKind = 'terms' | 'privacy';

interface LegalSection {
  heading: string;
  body: string;
}

const TERMS_SECTIONS: LegalSection[] = [
  {
    heading: '١. طبيعة الخدمة',
    body: 'مرح منصة اجتماعية للغرف الصوتية والدردشة والألعاب الاجتماعية. باستخدامك التطبيق فأنت توافق على هذه الشروط، وإن لم توافق فلا تستخدم الخدمة.',
  },
  {
    heading: '٢. الحساب والأهلية',
    body: 'يجب أن تكون بالغاً سن الرشد في بلدك أو تستخدم الخدمة بإشراف ولي أمرك. أنت مسؤول عن سرية بيانات دخولك وعن كل نشاط يتم من حسابك، وعن صحة المعلومات التي تقدمها عند التسجيل.',
  },
  {
    heading: '٣. قواعد السلوك',
    body: 'يُمنع التحرش والتهديد وخطاب الكراهية والمحتوى الجنسي مع القاصرين والاحتيال وانتحال الشخصية ونشر بيانات الآخرين الخاصة وإرسال الرسائل المزعجة. الغرف الصوتية مباشرة، فلا تشارك معلومات حساسة على المايكروفون. يحق للإدارة كتم أو طرد أو إيقاف أي حساب يخالف هذه القواعد دون إشعار مسبق عند الضرورة.',
  },
  {
    heading: '٤. العملات والهدايا الافتراضية',
    body: 'الذهب والألماس والهدايا عناصر افتراضية داخل التطبيق فقط، لا قيمة نقدية لها خارج المنصة ولا تُستبدل بمال حقيقي إلا وفق برامج وكالات معلنة داخل التطبيق إن وجدت. يحق للإدارة تعديل الأسعار والمكافآت ومصادرة الأرصدة المكتسبة بالغش أو استغلال الثغرات.',
  },
  {
    heading: '٥. المشتريات',
    body: 'تتم المشتريات داخل التطبيق عبر متجر التطبيقات في جهازك وتخضع لسياساته في الدفع والاسترداد. تحقق من الحزمة قبل الشراء، فالعناصر الافتراضية تُسلَّم فوراً غالباً ولا تُسترد بعد استهلاكها إلا وفق سياسة المتجر والقانون.',
  },
  {
    heading: '٦. المحتوى الذي تنشره',
    body: 'تبقى ملكية محتواك لك، وتمنح مرح ترخيصاً لعرضه وتخزينه داخل الخدمة لتشغيلها. أنت مسؤول عن محتواك وعن امتلاكك حقوق نشره.',
  },
  {
    heading: '٧. حدود المسؤولية والتعديلات',
    body: 'تُقدَّم الخدمة كما هي دون ضمان خلوها من الانقطاع. قد نعدّل هذه الشروط أو المميزات، وسنعلن التغييرات الجوهرية داخل التطبيق، ويُعد استمرارك في الاستخدام قبولاً بها.',
  },
];

const PRIVACY_SECTIONS: LegalSection[] = [
  {
    heading: '١. البيانات التي نجمعها',
    body: 'بيانات الحساب مثل الاسم الظاهر والبريد الإلكتروني أو رقم الهاتف إن قدمته، وصورة الملف الشخصي، وبيانات الاستخدام مثل الغرف والرسائل والهدايا والألعاب والأرصدة الافتراضية، وبيانات تقنية مثل نوع الجهاز وعنوان IP وسجلات الأمان.',
  },
  {
    heading: '٢. كيف نستخدمها',
    body: 'لتشغيل الحساب والغرف الصوتية والألعاب، وإرسال أكواد التحقق، ومنع الغش وإساءة الاستخدام، وتحسين الأداء، والرد على طلبات الدعم، والامتثال للالتزامات القانونية.',
  },
  {
    heading: '٣. الصوت والرسائل',
    body: 'الصوت في الغرف يمر عبر خوادمنا لنقله للمشاركين، ولا نسجّله افتراضياً. الرسائل والمحتوى المنشور داخل الغرف قد يراه المشاركون والمشرفون لأغراض الإشراف والسلامة.',
  },
  {
    heading: '٤. المشاركة مع مزودي الخدمة',
    body: 'نشارك الحد الأدنى اللازم مع مزودي الاستضافة وقاعدة البيانات وإرسال البريد والرسائل ومعالجة مشتريات متجر التطبيقات، ولا نبيع بياناتك الشخصية. قد نكشف بيانات عند طلب قانوني ملزم أو لحماية سلامة المستخدمين.',
  },
  {
    heading: '٥. الحفظ والأمان',
    body: 'نحتفظ ببياناتك طالما حسابك نشط أو بقدر ما يلزم قانونياً وتشغيلياً. نستخدم تشفير الاتصال وتجزئة كلمات المرور وضوابط وصول، ولا توجد وسيلة حماية مضمونة بالكامل.',
  },
  {
    heading: '٦. حقوقك',
    body: 'يمكنك طلب الوصول إلى بياناتك أو تصحيحها أو حذف حسابك وبياناته عبر قنوات الدعم داخل التطبيق. قد نحتفظ بسجلات محدودة بعد الحذف لأغراض الأمان ومنع الاحتيال والامتثال القانوني.',
  },
  {
    heading: '٧. الأطفال والتعديلات',
    body: 'الخدمة ليست موجهة للأطفال دون السن المسموح في بلدك، ونحذف حسابات القاصرين عند علمنا بها. قد نحدّث هذه السياسة وسنعلن التغييرات الجوهرية داخل التطبيق.',
  },
];

export const LegalView: React.FC<{ kind: LegalDocKind; onClose: () => void }> = ({
  kind,
  onClose,
}) => {
  const isTerms = kind === 'terms';
  const sections = isTerms ? TERMS_SECTIONS : PRIVACY_SECTIONS;
  // z-[95]: فوق شريط إشعار التحديث (z-[90]) حتى لا يغطي عنوان هذه النافذة.
  // Slice 24: focus trap; Escape closes exactly like the backdrop
  // click and the existing close buttons. Mounted only while open.
  const trapRef = useFocusTrap(true, onClose);
  return (
    <div
      ref={trapRef}
      className="fixed inset-0 z-[95] flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={isTerms ? 'شروط الخدمة' : 'سياسة الخصوصية'}
      onClick={onClose}
    >
      <div
        dir="rtl"
        className="w-full max-w-lg max-h-[92vh] flex flex-col rounded-t-3xl sm:rounded-3xl bg-white text-slate-800 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
          <h2 className="text-base font-display font-extrabold">
            {isTerms ? 'شروط الخدمة' : 'سياسة الخصوصية'} — مرح
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="w-11 h-11 shrink-0 rounded-full hover:bg-slate-100 flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5 text-slate-500" />
          </button>
        </div>
        <div className="overflow-y-auto px-5 py-4 space-y-4 text-[13px] leading-relaxed">
          {sections.map((section) => (
            <section key={section.heading}>
              <h3 className="font-display font-extrabold text-slate-900 mb-1">{section.heading}</h3>
              <p className="text-slate-600">{section.body}</p>
            </section>
          ))}
          <p className="text-[11px] text-slate-400 pt-2 border-t border-slate-100">
            آخر تحديث: ديسمبر ٢٠٢٦. للاستفسار عن هذه الوثيقة تواصل مع دعم مرح داخل التطبيق.
          </p>
        </div>
        <div className="px-5 py-4 border-t border-slate-200">
          <button
            type="button"
            onClick={onClose}
            className="w-full min-h-[46px] rounded-full bg-teal-600 hover:bg-teal-500 text-white text-sm font-display font-extrabold cursor-pointer transition-colors"
          >
            فهمت، إغلاق
          </button>
        </div>
      </div>
    </div>
  );
};
