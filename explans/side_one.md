# الركن الأول: التهيئة والاتصال الآمن (`StripeModule` & `StripeClientService`)

هذا الشرح يفصّل **كيف نفكّر ونبني الركن الأول من الصفر**: ماذا نحتاج قبل كتابة الكود؟ لماذا صممنا كل ملف وكل سطر بهذه الطريقة؟ وما المقابل الحرفي له عندما تربط **Fawry مع SAP**؟

---

## 1) الهدف الهندسي من الركن الأول (قبل ما نكتب سطر كود)

عندنا أكثر من جزء في الباك إند يحتاج يتكلم مع Stripe:
- **`StripeOutboundService`:** يحتاج ينادي Stripe API عشان يفتح Checkout Session.
- **`StripeWebhookService`:** يحتاج أدوات Stripe عشان يتحقق من توقيع الـ Webhook القادم.

لو كل Service عملت `new Stripe('sk_test_...')` جواها لوحدها، هنقع في **4 كوارث**:
1. تكرار قراءة المفاتيح وإعدادات الاتصال في أكثر من مكان.
2. احتمال استخدام إصدار API مختلف من ملف لآخر.
3. صعوبة تغيير المفتاح أو إضافة Header/Proxy مستقبلاً.
4. صعوبة استبدال Stripe بـ **Mock** أثناء الـ Unit Tests.

**الحل:** نعزل تهيئة الاتصال بـ Stripe كلها في **مكان واحد مركزي** (`StripeModule` + `StripeClientService`) بحيث يكون هو "مصدر الاتصال الوحيد" للتطبيق كله.

---

## 2) الخطوة 0: علشان نبني الركن ده، لازم الأول نجيب إيه ونجهّز إيه؟

قبل كتابة أي كلاس في NestJS، كان لازم نجهز **3 أشياء أساسية**:

### أ) المفاتيح السرية (Credentials) من بوابة الدفع
أي بوابة دفع تعطيك نوعين أساسيين من الأسرار (وليس سرًا واحدًا):
1. **`STRIPE_SECRET_KEY`** (`sk_test_...` أو Restricted Key `rk_test_...`):
   - **لازمته:** يثبت هويتك وأنت **خارج (`Outbound`)** من السيرفر بتاعك تنادي Stripe API.
   - **خطورته:** لو اتسرق، أي حد يقدر ينشئ عمليات أو يستعلم عن حسابك؛ لذلك ممنوع تمامًا يظهر في الـ Frontend أو في الكود.
2. **`STRIPE_PUBLISHABLE_KEY`** (`pk_test_...`):
   - **لازمته:** مفتاح عام لو الـ Frontend استعمل Stripe Elements/JS مباشرة (مخزّن في `.env` عندنا كإعداد قياسي).
3. **`STRIPE_WEBHOOK_SECRET`** (`whsec_...`):
   - **بنجيبه منين؟** من Stripe Dashboard عند تسجيل Webhook Endpoint، أو محليًا من مخرجات أمر `stripe listen --forward-to localhost:3000/api/webhooks/stripe`.
   - **لازمته:** سر مشترك للاتصالات **الواردة (`Inbound`)**؛ بيه بنتأكد أن رسالة الـ Webhook جاية من Stripe فعلًا مش من مهاجم.

### ب) مكان آمن للمفاتيح (`.env` + `.gitignore` + `.env.example`)
- **عملنا إيه:** حطينا القيم الفعلية في ملف `.env` فقط، وأضفنا `.env` داخل `.gitignore` علشان Git ما يرفعش الأسرار أبدًا.
- وعملنا `.env.example` بقيم وهمية (`sk_test_your_secret_key_here`) علشان أي مطور تاني يفتح المشروع يعرف إيه المتغيرات المطلوبة من غير ما نسرب مفاتيحنا.

### ج) المكتبات المطلوبة في `package.json`
1. **`stripe` (`^23.2.0`):** الـ SDK الرسمي لـ Stripe في Node/TypeScript (بيسهل طلبات الـ API، ويوفر أنواع TypeScript، وفيه دالة التحقق من التوقيع `webhooks.constructEvent`).
2. **`@nestjs/config` (`^4.0.0`):** المكتبة الرسمية في NestJS لقراءة `.env` وتوفيره عبر خدمة اسمها `ConfigService`.

---

## 3) الخطوة 1: تحميل `.env` أول ما السيرفر يقوم (`ConfigModule`)

قبل ما `StripeClientService` تقدر تقرأ `STRIPE_SECRET_KEY`، لازم حد يقرأ ملف `.env` ويحمله في الذاكرة أول ما التطبيق يشتغل!

لذلك في الجذر [`src/app.module.ts`](file:///c:/Users/ReMoST11/Downloads/strip_app/src/app.module.ts#L22-L24) حطينا أول استيراد:
```ts
ConfigModule.forRoot({
  isGlobal: true,
}),
```
- **عملنا كده علشان:** أول ما NestJS يبدأ، `ConfigModule` يقرأ ملف `.env` ويوفر خدمة اسمها `ConfigService` في التطبيق كله (`isGlobal: true`) بدون ما نحتاج نعيد استيراد `ConfigModule` في كل Module فرعي.

---

## 4) الخطوة 2: بناء `StripeClientService` (تحليل الكود سطرًا بسطر)

الملف: [`src/stripe/stripe-client.service.ts`](file:///c:/Users/ReMoST11/Downloads/strip_app/src/stripe/stripe-client.service.ts#L1-L54)

خلينا نمشي فيه حتة حتة:

### أ) تثبيت إصدار الـ API (السطر 8)
```ts
export const STRIPE_API_VERSION: Stripe.LatestApiVersion = '2026-11-18.endive';
```
- **إزاي جبنا التاريخ/النسخة دي؟**
  مكتبة `stripe@23.2.0` اللي ثبتناها في `node_modules` جاي معاها ملف `node_modules/stripe/cjs/apiVersion.d.ts` مكتوب فيه إن أحدث نسخة متوافقة مع أنواع TypeScript بتاعتها هي `"2026-11-18.endive"`.
- **ليه ثبتناها؟**
  1. لو Stripe أطلق نسخة API جديدة في المستقبل وغيرت شكل بعض الحقول، تطبيقنا يفضل شغال على العقد الموثّق اللي اختبرناه وما ينهارش فجأة.
  2. تحت وضع `strict: true` في TypeScript، تطابق النسخة مع `Stripe.LatestApiVersion` بيضمن إن الـ Autocomplete والأنواع تشتغل بدون أي `as any`.

### ب) تجهيز الكلاس للحقن وحماية الكائن (السطور 15–17)
```ts
@Injectable()
export class StripeClientService {
  private readonly client: Stripe;
```
- **`@Injectable()`:** معناها أن NestJS هو اللي ينشئ نسخة واحدة (**Singleton**) من الكلاس ده عند بدء التشغيل، ويحقنها لأي خدمة تطلبه.
- **`private readonly client: Stripe`:** جعلنا `client` خاص ومقروء فقط؛ يعني لا يمكن تعديله من بره الكلاس، وإنما أي خدمة تاخده عبر `getClient()`.

### ج) الـ `constructor`: قراءة المفتاح + مبدأ `Fail-Fast` (السطور 19–31)
```ts
  constructor(private readonly configService: ConfigService) {
    const secretKey = this.configService.get<string>('STRIPE_SECRET_KEY');
    if (!secretKey) {
      throw new Error(
        'Missing required environment configuration: STRIPE_SECRET_KEY',
      );
    }

    this.client = new Stripe(secretKey, {
      apiVersion: STRIPE_API_VERSION,
      typescript: true,
    });
  }
```
لاحظ تسلسل التفكير هنا:
1. **حقنا `ConfigService`:** علشان نقرأ الإعدادات بطريقة NestJS النظيفة (مش `process.env` العشوائي في كل مكان).
2. **فحصنا وجود `STRIPE_SECRET_KEY` فورًا:**
   ده مبدأ هندسي شهير اسمه **Fail-Fast** ("لو فيه إعداد ناقص، افشل فورًا لحظة تشغيل السيرفر برسالة واضحة، بدل ما تشتغل وتفشل في وش العميل وقت الدفع!").
3. **أنشأنا كائن `new Stripe(secretKey, { apiVersion, typescript: true })`:**
   - وفق أحدث إرشادات Stripe الرسمية: بننشئ `StripeClient` مستقل بإعداداته بدل استخدام إعدادات عامة (Global Key Setters) القديمة.
   - هذا يحفظ المفتاح جوه الكائن ويبعده عن التسرب أو التضارب.

> **تذكّر ما حدث معك عمليًا في شاشة SLG1:**
> فحص `if (!secretKey)` يتأكد أن المفتاح **غير فارغ**، لكن لما كان ملف `.env` فيه سطر مكرر `STRIPE_SECRET_KEY=sk_test_placeholder` في آخره، القيمة كانت موجودة كنص لكنها غير صالحة عند Stripe، فالسيرفر اشتغل ورفضه Stripe بـ `401 Invalid API Key` وقت المحاولة.
> *(كفكرة احترافية إضافية في الإنتاج: تقدر كمان تفحص أن المفتاح يبدأ بـ `sk_` أو `rk_` وما ينتهيش بـ `placeholder` قبل ما تسمح للسيرفر يقوم!)*

### د) إتاحة الكائن عبر `getClient()` (السطور 36–38)
```ts
  getClient(): Stripe {
    return this.client;
  }
```
- **عملنا الدالة دي علشان:**
  1. `StripeOutboundService` تنادي `this.stripeClientService.getClient().checkout.sessions.create(...)`.
  2. `StripeWebhookService` تنادي `this.stripeClientService.getClient().webhooks.constructEvent(...)`.
  3. وفي الاختبارات (`Unit` و `E2E`) نقدر نعمل Mock أو Spy على `getClient()` بسهولة تامة!

### هـ) جلب سر التوقيع عبر `getWebhookSecret()` (السطور 43–53)
```ts
  getWebhookSecret(): string {
    const webhookSecret = this.configService.get<string>(
      'STRIPE_WEBHOOK_SECRET',
    );
    if (!webhookSecret) {
      throw new Error(
        'Missing required environment configuration: STRIPE_WEBHOOK_SECRET',
      );
    }
    return webhookSecret;
  }
```
- **لماذا جلبناه في دالة مستقلة بدل ما نقفّله في الـ `constructor`؟**
  لأن أحيانًا في التشغيل المحلي الأولي أو بعض الاختبارات بنشغّل إنشاء الفواتير والـ Outbound قبل ما نشغّل `stripe listen` ونحصل على `whsec_...`. فلو حطيناه في الدالة دي، وقت وصول أي Webhook فعلي لازم يكون موجود ومش فاضي، وإلا يرمي Error واضح.

---

## 5) الخطوة 3: تغليف الخدمة داخل `StripeModule` وجعلها `@Global()`

الملف: [`src/stripe/stripe.module.ts`](file:///c:/Users/ReMoST11/Downloads/strip_app/src/stripe/stripe.module.ts#L1-L13)

```ts
@Global()
@Module({
  providers: [StripeClientService],
  exports: [StripeClientService],
})
export class StripeModule {}
```

ليه عملنا كل كلمة في الـ 5 سطور دول؟
1. **`providers: [StripeClientService]`:** بنقول لـ NestJS "أنشئ نسخة واحدة من الخدمة دي وأدرها جوه الـ Module ده".
2. **`exports: [StripeClientService]`:** لو نسينا السطر ده، ما فيش أي Module تاني في المشروع هيقدر يستخدم `StripeClientService`! الـ `exports` هي اللي بتدي تصريح الخروج.
3. **`@Global()`:** لأن بوابة الاتصال بنية تحتية مشتركة (زي `PrismaModule` و `LoggingModule`). بفضل `@Global()`، يكفي نستورد `StripeModule` **مرة واحدة فقط** في [`src/app.module.ts`](file:///c:/Users/ReMoST11/Downloads/strip_app/src/app.module.ts#L30) فتصبح `StripeClientService` متاحة تلقائيًا لـ `PaymentGatewayModule` و `WebhooksModule` بدون إعادة كتابة `imports: [StripeModule]`.

---

## 6) ملخص تدفق البناء في الركن الأول

```text
1. نجيب المفاتيح من Stripe (sk_test, whsec) ──> نحطها في .env (وممنوع تتسجل في Git)
2. نثبت مكتبات stripe + @nestjs/config
3. نشغل ConfigModule.forRoot({ isGlobal: true }) في AppModule علشان .env يتقرأ
4. نبني StripeClientService:
   - تقرأ STRIPE_SECRET_KEY عبر ConfigService (Fail-Fast لو ناقص)
   - تنشئ new Stripe(secretKey, { apiVersion: STRIPE_API_VERSION })
   - توفر getClient() و getWebhookSecret()
5. نغلفها في StripeModule مع @Global() و exports: [StripeClientService]
6. نربط StripeModule جوه AppModule مرة واحدة فقط
```

---

## 7) إزاي تطبق نفس الركن ده بالضبط في Fawry ↔ SAP؟

لما تروح تبني مشروع **Fawry with SAP**، هتمشي على **نفس خطوات التفكير بالترتيب**:

| الخطوة | في `strip_app` (NestJS + Stripe) | في **SAP + Fawry** (ABAP / Enterprise) |
| --- | --- | --- |
| **1. قبل الكود: هتجيب إيه؟** | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, API Version | `Fawry Base URL` (Staging/Prod)، `MerchantCode`، `SecurityKey` (اللي بتحسب بيه SHA-256)، وشهادة TLS/SSL لو HTTPS |
| **2. فين تخزّن العنوان والأسرار؟** | `.env` (مفصول عن الكود ومُبعد عن Git) + `ConfigModule` | **العنوان والـ SSL:** في **`SM59`** (RFC Destination من نوع `G` — HTTP Connection to External Server) + شهادات **`STRUST`**.<br>**المفاتيح (`MerchantCode` / `SecurityKey`):** في **`SSFA` / `SECSTORE`** أو جدول إعدادات Z-Table بصلاحيات مقيدة (ممنوع Hardcoded في كود ABAP!) |
| **3. كلاس البوابة الموحد** | `StripeClientService` (`getClient()`, `getWebhookSecret()`) | كلاس ABAP موحد مثل `ZCL_FAWRY_CONFIG` أو `ZCL_FAWRY_CLIENT` بيعمل `cl_http_client=>create_by_destination( 'ZFAWRY_API' )` ويجلب الأسرار من Secure Store ويرمي Exception واضح لو الـ Destination أو المفتاح مش متعرف (`Fail-Fast`) |
| **4. إتاحته لكل البرامج** | `@Global() StripeModule` | Class / Package مشترك في SAP يستدعيه برنامج الـ Outbound وخدمة الـ Inbound `SICF` |

> **القاعدة الذهبية اللي تاخدها من الركن الأول:**
> **افصل دائمًا "الاتصال والإعدادات والمفاتيح" في طبقة مستقلة عن "منطق الدفع والمحاسبة".** بهذه الطريقة، يوم ما تتغير مفاتيح Sandbox إلى Production أو يتغير عنوان API، بتعدّل في الإعدادات (`env` / `SM59`) ومكان واحد فقط بدون لمس كود الفواتير أو القيود المحاسبية.
