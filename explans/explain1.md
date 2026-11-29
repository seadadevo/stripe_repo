# الدليل التقني الشامل: فهم NestJS وهيكلة مشروع Mini SAP O2C Stripe

هذا الدليل مكتوب لك خطوة بخطوة حتى لو لم تتعامل مع **NestJS** من قبل. سنبدأ أولاً بفهم **كيف يعمل NestJS ولماذا بُني بهذه الطريقة**، ثم نشرح **تقسيمة المشروع (`strip_app`) ملفًا بملف**، وبعدها نشرح **المفاهيم الهندسية المتقدمة** داخل الكود، وأخيرًا **كيف تعدّل أو تضيف ميزة جديدة بنفسك**.

---

## الجزء الأول: ما هو NestJS وكيف يعمل؟ (من الصفر)

لو كنت تعرف **Express.js** سابقًا، فـ Express يمنحك حرية كاملة: تكتب ملفًا واحدًا أو عشرة ملفات وتضع كل شيء في أي مكان. هذه الحرية تتحول إلى فوضى عندما يكبر المشروع.

**NestJS** هو Framework مبني فوق Express (أو Fastify)، ومكتوب بـ **TypeScript** بالكامل، وفكرته مستوحاة من **Angular** و **Spring Boot** و **SAP Packages**:
يجبرك أن تقسم تطبيقك إلى **وحدات واضحة (`Modules`)**، وتفصل **استقبال الطلبات (`Controllers`)** عن **منطق العمل (`Services`)**، ويربطهم ببعض تلقائيًا عبر **حقن التبعيات (`Dependency Injection`)**.

### المفاهيم الستة الأساسية في NestJS (مع أمثلة من مشروعنا)

#### 1. الـ Module (`@Module`) — "صندوق أو حزمة التنظيم"
كل ميزة مستقلة في المشروع لها **Module** خاص بها يحدد:
- `imports`: ما هي الـ Modules الأخرى التي يحتاجها هذا الـ Module؟
- `controllers`: ما هي الـ Controllers التي تستقبل HTTP requests داخل هذا الـ Module؟
- `providers`: ما هي الـ Services التي تعمل داخل هذا الـ Module؟
- `exports`: ما هي الـ Services التي نسمح لـ Modules أخرى باستخدامها؟

> **مثال من مشروعنا:**
> في `src/invoices/invoices.module.ts`:
> ```ts
> @Module({
>   imports: [PaymentGatewayModule], // نحتاج خدمة الدفع من هنا
>   controllers: [InvoicesController],
>   providers: [InvoicesService],
>   exports: [InvoicesService],
> })
> export class InvoiceModule {}
> ```
> لاحظ أن `InvoiceModule` احتاج `StripeOutboundService`، ولأنها موجودة داخل `PaymentGatewayModule` ومُصدرة في `exports`، قام `InvoiceModule` بعمل `imports: [PaymentGatewayModule]`.

**ماذا يعني `@Global()`؟**
لو هناك خدمة يحتاجها كل المشروع (مثل قاعدة البيانات `PrismaService` أو اللوجز `IntegrationLogService`)، بدل ما نكتب `imports: [PrismaModule]` في كل ملف، نضع فوقها `@Global()` مرة واحدة (كما في `PrismaModule` و `StripeModule` و `LoggingModule`) وتستورد في `AppModule` فتصبح متاحة للجميع تلقائيًا.

---

#### 2. الـ Controller (`@Controller`) — "بوابة الاستقبال فقط"
مهمة الـ Controller **فقط** أن يستقبل طلب HTTP، يستخرج البيانات (`@Body`, `@Param`, `@Query`, `@Headers`, `@Req`)، يمررها إلى الـ Service، ويرجع النتيجة.
**قاعدة ذهبية:** لا تكتب منطق قاعدة بيانات أو حسابات مالية داخل الـ Controller!

> **أهم الـ Decorators المستخدمة في مشروعنا:**
> - `@Controller('api/invoices')`: كل مسار داخل هذا الكلاس يبدأ بـ `/api/invoices`.
> - `@Get()`: يستجيب لـ `GET /api/invoices`.
> - `@Get(':id')` مع `@Param('id') id: string`: يستخرج الـ `id` من الرابط مثل `/api/invoices/abc123`.
> - `@Post()` مع `@Body() dto: CreateInvoiceDto`: يقرأ الـ JSON القادم في جسم الطلب.
> - `@Post(':id/pay')`: يستجيب لـ `POST /api/invoices/:id/pay`.
> - `@HttpCode(HttpStatus.OK)`: لتغيير كود النجاح الافتراضي للـ `POST` (الذي يكون `201` عادة) إلى `200` كما في `StripeWebhookController`.

---

#### 3. الـ Provider / Service (`@Injectable`) — "العقل الذي ينفذ الشغل"
أي كلاس عليه `@Injectable()` يعني أن NestJS يستطيع إنشاء نسخة (Instance) منه وإدارتها وحقنها في أي مكان آخر.
كل منطق الأعمال (إنشاء رقم الفاتورة، الاتصال بـ Stripe، التحقق من الـ Webhook، الترحيل المحاسبي) يعيش داخل الـ Services.

---

#### 4. حقن التبعيات (`Dependency Injection` / `DI`) — "كيف يتعرف الكلاس على غيره؟"
بدل أن تكتب بيدك:
```ts
// ❌ طريقة تقليدية صعبة الاختبار والربط
const prisma = new PrismaService();
const service = new InvoicesService(prisma);
```
في NestJS تكتب فقط في الـ `constructor`:
```ts
// ✅ Dependency Injection
@Injectable()
export class InvoicesService {
  constructor(private readonly prisma: PrismaService) {}
}
```
عند تشغيل التطبيق، يقوم NestJS تلقائيًا ببناء الـ **IoC Container** (حاوية التبعيات)، وينشئ نسخة واحدة مشتركة (**Singleton**) من `PrismaService` ويحقنها داخل `InvoicesService` و `FiClearingService` و `StripeOutboundService`... إلخ.

**لماذا الـ DI مهم جدًا؟**
1. لا تنشئ اتصالات مكررة بقاعدة البيانات أو Stripe Client.
2. أثناء الـ Unit Tests (`*.spec.ts`) يمكنك استبدال `PrismaService` الحقيقية بنسخة وهمية (`Mock`) بسهولة بدون لمس قاعدة البيانات الحقيقية!

---

#### 5. الـ DTOs والـ `ValidationPipe` — "بوابة الفحص والتحويل قبل دخول الطلب"
الـ **DTO (Data Transfer Object)** هو كلاس يصف شكل البيانات المتوقعة في الـ Request ومعه قواعد التحقق باستخدام `class-validator` و `class-transformer`.

في `src/main.ts` فعّلنا هذا السطر عالميًا على كل التطبيق:
```ts
app.useGlobalPipes(
  new ValidationPipe({
    whitelist: true,
    transform: true,
  }),
);
```
ماذا يفعل هذان الخياران؟
- `whitelist: true`: أي حقل إضافي غير معرّف داخل الـ DTO يتم حذفه تلقائيًا (حماية أمنية).
- `transform: true`: يحوّل الـ JSON العادي إلى Instance من كلاس الـ DTO ويشغّل `@Transform(...)` (مثلاً تحويل `' USD '` إلى `'usd'` في `CreateInvoiceDto`).
- ولو أرسل العميل قيمة سالبة في `amountCents` أو ترك `customerName` فارغًا، يرد NestJS تلقائيًا بـ **HTTP 400 Bad Request** قبل أن يصل الطلب للـ Controller أصلًا!

---

#### 6. الاستثناءات المدمجة (`Built-in HTTP Exceptions`)
بدل كتابة `res.status(404).json(...)` في كل مكان، في NestJS ترمي استثناءً واضحًا من `@nestjs/common` وهو يترجمه تلقائيًا إلى استجابة HTTP قياسية:
- `BadRequestException` → `400` (توقيع Webhook غير صالح أو مدخلات خاطئة).
- `NotFoundException` → `404` (فاتورة غير موجودة).
- `ConflictException` → `409` (محاولة دفع فاتورة حالتها `PAID` أو `PENDING_PAYMENT` بالفعل).
- `BadGatewayException` → `502` (فشل الاتصال الخارجي مع Stripe API).

---

### دورة حياة الطلب في NestJS (`Request Lifecycle`)

```mermaid
flowchart LR
    A["HTTP Request"] --> B["Express Middleware + rawBody"]
    B --> C["ValidationPipe (DTO Check)"]
    C --> D["Controller Route"]
    D --> E["Service (@Injectable)"]
    E --> F["PrismaService (SQLite) / StripeClientService"]
    E -->|Error| G["Exception Handler -> 400/404/409/502 JSON"]
    E -->|Success| H["HTTP 200/201 JSON Response"]
```

---

## الجزء الثاني: تقسيمة مشروع `strip_app` (Structure & Architecture)

اعتمدنا معمارية **Feature-Modular + Layered Architecture** مستوحاة من SAP Enterprise Patterns:

```text
strip_app/
├── prisma/
│   ├── schema.prisma          # تعريف الجداول والـ Enums (OpenSQL / DDIC Tables)
│   ├── seed.ts                # تعبئة 3 فواتير OPEN مبدئية
│   ├── migrations/            # تاريخ تغييرات قاعدة البيانات
│   └── dev.db                 # ملف قاعدة بيانات SQLite المحلي
├── public/
│   └── index.html             # واجهة مبسطة مدمجة يخدمها NestJS على /
├── src/
│   ├── main.ts                # نقطة التشغيل (rawBody, CORS, Global ValidationPipe)
│   ├── app.module.ts          # الـ Root Module الذي يجمع كل شيء
│   │
│   ├── common/contracts/      # العقود والـ DTOs المشتركة (SAP DDIC Structures)
│   │   ├── invoice.contracts.ts
│   │   ├── accounting.contracts.ts
│   │   ├── webhook.contracts.ts
│   │   ├── logging.contracts.ts
│   │   └── index.ts
│   │
│   ├── prisma/                # @Global() — طبقة قاعدة البيانات
│   ├── stripe/                # @Global() — تهيئة Stripe SDK بإصدار ثابت
│   ├── logging/               # @Global() — خدمة التسجيل SLG1
│   │
│   ├── invoices/              # إدارة الفواتير (VF01 / VF03)
│   ├── payment-gateway/       # بوابة الدفع الصادرة لـ Stripe (CL_HTTP_CLIENT / SM59)
│   ├── accounting/            # المحرك المحاسبي ودفتر الأستاذ (BAPI_ACC_DOCUMENT_POST / ACDOCA)
│   ├── webhooks/              # استقبال والتحقق من Stripe Webhooks (SICF / EDIDC)
│   └── logs/                  # نقطة API لقراءة اللوجز (GET /api/logs)
└── test/
    ├── jest-e2e.json
    └── payment-flow.e2e-spec.ts
```

### لماذا قسمنا كل جزء بهذا الشكل؟

1. **فصل الـ Global Infrastructure عن الـ Business Features:**
   - `prisma/` و `stripe/` و `logging/` هي بنية تحتية مشتركة (`@Global()`).
   - `invoices/` و `payment-gateway/` و `accounting/` و `webhooks/` و `logs/` هي وحدات أعمال مستقلة.
2. **فصل `invoices` عن `payment-gateway`:**
   - `InvoicesService` مسؤول عن الفاتورة داخل نظامنا (إنشاؤها، ترقيمها التسلسلي `INV-YYYY-XXXX`، عرضها).
   - `StripeOutboundService` مسؤول فقط عن التواصل مع Stripe لإنشاء Checkout Session وتحديث الحالة وتسجيل اللوج الصادر.
   - لو غدًا أردت إضافة بوابة دفع ثانية (مثل PayPal أو Paymob)، لن تعدّل في `InvoicesService`!
3. **فصل `webhooks` عن `accounting`:**
   - `StripeWebhookService` وظيفته أمنية وتكاملية فقط: يتحقق من التوقيع، يمنع التكرار (`WebhookEvent`)، ويفهم نوع الحدث (`checkout.session.completed` vs `expired`).
   - `FiClearingService` وظيفته محاسبية بحتة: لا يعرف أي شيء عن HTTP أو Stripe Signatures! هو فقط يستقبل `(tx, invoiceId, providerRef, amountCents)` ويرحّل مستند التسوية والقيود المزدوجة.
4. **فصل `logging` (الكتابة) عن `logs` (نقطة الـ HTTP للقراءة):**
   - `IntegrationLogService` تعيش في `LoggingModule` (`@Global()`) لكي يستخدمها الجميع للكتابة، بينما `LogsController` في `LogsModule` مكانه فقط عرض الـ `GET /api/logs` بدون خلق Circular Dependency.
5. **مجلد `src/common/contracts/` (Single Source of Truth):**
   - يجمع كل الـ DTOs والـ Interfaces والثوابت (`GL_ACCOUNTS`) في مكان واحد حتى يتفق الـ Controller والـ Service والـ Tests على نفس الأنواع بالضبط (`strict: true`).

### خريطة العلاقات بين الـ Modules

```mermaid
flowchart TB
    App["AppModule (Root)"]
    Config["ConfigModule (@nestjs/config - Global)"]
    Static["ServeStaticModule (/ -> public/, exclude /api/{*path})"]
    Prisma["PrismaModule (@Global)"]
    Stripe["StripeModule (@Global)"]
    Logging["LoggingModule (@Global)"]

    Inv["InvoiceModule"]
    Pay["PaymentGatewayModule"]
    Web["WebhooksModule"]
    Acc["AccountingModule"]
    Logs["LogsModule"]

    App --> Config
    App --> Static
    App --> Prisma
    App --> Stripe
    App --> Logging
    App --> Inv
    App --> Pay
    App --> Web
    App --> Acc
    App --> Logs

    Inv -->|imports| Pay
    Web -->|imports| Acc
```

### نظرة سريعة على أهم الملفات وتفاصيلها

- **`src/main.ts`:**
  - `NestFactory.create(AppModule, { rawBody: true })`: يحفظ الجسم الخام للطلب في `req.rawBody` كـ `Buffer`.
  - `app.enableCors({ origin: true, credentials: true })`: يسمح لواجهة `strip_app_front` (على بورت `5173`) بالاتصال بالباك إند (`3000`).
  - `app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }))`.
- **`src/app.module.ts`:**
  - يستعمل `ServeStaticModule.forRoot({ rootPath: join(process.cwd(), 'public'), exclude: ['/api/{*path}'] })`.
  - **تفصيلة مهمة في NestJS 11 / Express 5:** كتبنا `'/api/{*path}'` بدل `'/api*'` لأن Express 5 يستخدم `path-to-regexp v8` الذي يرفض الـ wildcard القديم.
- **`src/stripe/stripe-client.service.ts`:**
  - يقرأ `STRIPE_SECRET_KEY` و `STRIPE_WEBHOOK_SECRET` عبر `ConfigService`.
  - يثبّت إصدار الـ API: `STRIPE_API_VERSION: Stripe.LatestApiVersion = '2026-11-18.endive'`.
- **`src/invoices/invoices.service.ts`:**
  - يولد `INV-${year}-${XXXX}` داخل `$transaction` مع Retry حتى 3 مرات في حال حدوث تصادم متزامن (`P2002`).
- **`src/payment-gateway/stripe-outbound.service.ts`:**
  - يسمح بالدفع فقط إذا كانت الفاتورة `OPEN` أو `EXPIRED` (ويرفض غيرها بـ `ConflictException`).
  - يلتزم بأحدث قواعد Stripe: لا يمرر `payment_method_types` لتفعيل طرق الدفع الديناميكية، يمرر `metadata` و `client_reference_id` و `integration_identifier`، ويمرر `idempotencyKey`.
  - يسجل النجاح والفشل في `IntegrationLogService` (`OUTBOUND`).
- **`src/webhooks/stripe-webhook.controller.ts` & `stripe-webhook.service.ts`:**
  - يقرأ `req.rawBody` و `headers['stripe-signature']`.
  - يستدعي `webhooks.constructEvent(rawBody, sig, webhookSecret)`. لو فشل التوقيع: يسجل لوج `400` ويرمي `BadRequestException`.
  - يفحص `WebhookEvent`؛ لو الحدث موجود يرد فورًا `200` بـ `{ received: true, duplicate: true, status: 'IGNORED' }`.
  - يعالج `checkout.session.completed` و `checkout.session.async_payment_succeeded` (بشرط `payment_status !== 'unpaid'`), و `checkout.session.expired` (يرجع `PENDING_PAYMENT` إلى `EXPIRED`), و `checkout.session.async_payment_failed` (إلى `FAILED`).
- **`src/accounting/fi-clearing.service.ts`:**
  - ينفذ الترحيل المحاسبي داخل `tx`، يولد `CLR-${year}-${XXXX}`، يحدث الفاتورة لـ `PAID`، ينشئ `ClearingDocument` + صفّين في `JournalEntry` (`DEBIT 101000-BANK-STRIPE` و `CREDIT 120000-AR-CUSTOMER`).

---

## الجزء الثالث: مفاهيم هندسية مهمة داخل الكود

### 1. لماذا `rawBody: true` ضروري للـ Webhook؟
في Express/NestJS العادي، الـ JSON body parser يقرأ النص القادم من الشبكة ويحوّله إلى JavaScript Object (`req.body`).
عندما تحاول التحقق من توقيع Stripe (`Stripe-Signature`)، فإن Stripe حسب توقيع **HMAC-SHA256** على **البايتات الأصلية الحرفية** التي أرسلها. إذا حولت النص إلى Object ثم أعدت تحويله بـ `JSON.stringify(req.body)`، قد يتغير ترتيب الحقول أو المسافات فيفشل التوقيع فورًا!
لذلك نُفعّل `{ rawBody: true }` في `main.ts` ونمرر `req.rawBody` (وهو `Buffer` لم يُلمس) مباشرةً إلى `stripe.webhooks.constructEvent(...)`.

### 2. مفهوم الـ Idempotency (عدم التكرار في الجهتين)
في الأنظمة المالية، تكرار عملية الدفع أو الترحيل المحاسبي كارثة. لدينا طبقتان للحماية:
1. **في الخروج (`StripeOutboundService`):**
   نرسل `idempotencyKey = o2c-checkout-${invoice.id}-${invoice.status}-${invoice.updatedAt.getTime()}`.
   - لو حدث انقطاع شبكة وأعدنا نفس الطلب لنفس الفاتورة في نفس الحالة، يعيد Stripe نفس الجلسة ولا ينشئ جلستين.
   - ولو انتهت الجلسة (`EXPIRED`) تغيّر `status` و `updatedAt`، فيتولد مفتاح جديد يسمح بفتح جلسة دفع جديدة للعميل!
2. **في الدخول (`StripeWebhookService`):**
   Stripe يضمن التوصيل مرة واحدة على الأقل (At-least-once delivery)، أي قد يصلك نفس الـ `evt_...` مرتين.
   - قبل المعالجة نبحث في `WebhookEvent` بـ `providerEventId`.
   - نضع قيد `@unique` على `providerEventId` في `prisma/schema.prisma`.
   - حتى لو وصل طلبان في نفس اللحظة بالمللي ثانية (**Race Condition**)، الثاني سيضرب في قيد الـ Unique (`P2002`) والكود يلتقط الخطأ ويرده كـ `duplicate: true` بدون أي قيد محاسبي مكرر!

### 3. مفهوم Atomic Transaction / SAP LUW (`prisma.$transaction`)
لاحظ أن `FiClearingService.postPaymentClearing` تأخذ أول معامل لها `tx: PrismaTransactionClient` وليس `this.prisma`!
لماذا؟
لأن `StripeWebhookService` يفتح `this.prisma.$transaction(async (tx) => { ... })` ويفعل شيئين معًا على نفس `tx`:
1. تسجيل الحدث في `WebhookEvent`.
2. ترحيل التسوية والقيود في `Invoice` + `ClearingDocument` + `JournalEntry`.

لو فشلت الخطوة الثانية لأي سبب (مثلاً الفاتورة غير موجودة)، تتراجع قاعدة البيانات تلقائيًا (**Rollback**) عن الخطوة الأولى أيضًا، فلا يُسجَّل `WebhookEvent` كـ `PROCESSED` لفاتورة لم تُدفع، ولا تُسجَّل `PAID` بدون قيود محاسبية!

### 4. التعامل بالسنتات (`amountCents: Int`) والقيد المزدوج
- نستخدم الأعداد الصحيحة (`Int`) بالسنتات دائمًا (`125000` بدل `1250.00`) لأن الأرقام العشرية (`Float`) في البرمجة تعاني من أخطاء تقريب مثل `0.1 + 0.2 = 0.30000000000000004`.
- كل تسوية تنتج قيدين متساويين تمامًا في القيمة ومختلفين في الاتجاه (`DEBIT` للبنك و `CREDIT` للعميل) بحيث يظل ميزان المراجعة متزنًا.

### 5. كيف نكتب ونقرأ الاختبارات في NestJS (`Unit` vs `E2E`)؟
- **Unit Tests (`src/**/*.spec.ts`):**
  تستخدم `Test.createTestingModule(...)` لإنشاء نسخة مصغرة من Module واحد فقط مع استبدال الاعتماديات بـ `jest.fn()` Mocks:
  - `src/payment-gateway/stripe-outbound.service.spec.ts`
  - `src/accounting/fi-clearing.service.spec.ts`
  - `src/webhooks/stripe-webhook.service.spec.ts`
- **E2E Tests (`test/payment-flow.e2e-spec.ts`):**
  ترفع التطبيق كاملًا (`NestFactory.create(AppModule, { rawBody: true })`) مع `ValidationPipe` وقاعدة بيانات SQLite الحقيقية ومكتبة `supertest` لإرسال طلبات HTTP حقيقية (بما فيها توقيع Webhook حقيقي مولّد بـ `stripe.webhooks.generateTestHeaderString`)، ثم تنظف البيانات التجريبية في `afterAll`.

---

## الجزء الرابع: كيف تتعامل مع المشروع وتضيف ميزة جديدة بنفسك؟

لنفترض أنك تريد إضافة ميزة جديدة، مثل **`POST /api/invoices/:id/cancel`** لإلغاء فاتورة حالتها `OPEN`:

1. **العقد (`Contracts`):**
   لو الميزة تحتاج Request Body أو Response جديد، عرّف الـ DTO أو Interface داخل `src/common/contracts/invoice.contracts.ts` (لا تنسَ إضافتها لـ `InvoiceStatus` في `prisma/schema.prisma` لو أضفت حالة جديدة، ثم `npx prisma migrate dev`).
2. **المنطق (`Service`):**
   في `src/invoices/invoices.service.ts`، أضف دالة `async cancel(id: string): Promise<InvoiceResponse>`:
   - ابحث عن الفاتورة (`findUnique`).
   - لو غير موجودة ارمِ `NotFoundException`.
   - لو حالتها ليست `OPEN` ارمِ `ConflictException`.
   - حدّثها عبر `this.prisma.invoice.update(...)`.
3. **البوابة (`Controller`):**
   في `src/invoices/invoices.controller.ts`، أضف:
   ```ts
   @Post(':id/cancel')
   async cancel(@Param('id') id: string): Promise<InvoiceResponse> {
     return this.invoicesService.cancel(id);
   }
   ```
4. **الاعتماديات (`Module`):**
   بما أن `InvoicesController` و `InvoicesService` داخل نفس `InvoiceModule`، لا تحتاج لتعديل أي Module آخر. (أما لو احتجت الخدمة في Module ثانٍ، أضفها في `exports` واعمل `imports` في الـ Module الثاني).
5. **الاختبار والتحقق (`Build & Test`):**
   ```powershell
   npx tsc --noEmit
   npm run build
   npm test
   npm run test:e2e
   ```

---

## أوامر سريعة ستحتاجها دائمًا

| الأمر | ماذا يفعل؟ |
| --- | --- |
| `npm run start:dev` | تشغيل NestJS في وضع التطوير مع Watch تلقائي للتعديلات |
| `npx tsc --noEmit` | فحص كل أنواع TypeScript الصارمة (`strict: true`) بدون إخراج ملفات |
| `npm run build` | بناء المشروع داخل مجلد `dist/` |
| `npm test` | تشغيل اختبارات الـ Unit (`src/**/*.spec.ts`) |
| `npm run test:e2e` | تشغيل اختبارات التدفق الكامل (`test/payment-flow.e2e-spec.ts`) |
| `npx prisma migrate dev` | تطبيق أي تعديل في `prisma/schema.prisma` على قاعدة البيانات وتوليد Client |
| `npx prisma generate` | إعادة توليد أنواع `@prisma/client` لـ TypeScript والـ IDE |
| `npx prisma studio` | فتح واجهة مرئية في المتصفح لتصفح جداول SQLite بسهولة |
| `stripe listen --forward-to localhost:3000/api/webhooks/stripe` | توجيه أحداث Stripe الحقيقية إلى جهازك المحلي أثناء التطوير |
