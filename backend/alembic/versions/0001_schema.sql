CREATE TABLE organizations (
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	name VARCHAR(200) NOT NULL, 
	PRIMARY KEY (id)
);

CREATE TABLE roles (
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	name VARCHAR(40) NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (name)
);

CREATE TABLE audit_logs (
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	organization_id UUID NOT NULL, 
	actor_id UUID NOT NULL, 
	action VARCHAR(80) NOT NULL, 
	entity_id UUID NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (organization_id, id), 
	FOREIGN KEY(organization_id) REFERENCES organizations (id)
);

CREATE INDEX ix_audit_logs_organization_id ON audit_logs (organization_id);

CREATE INDEX ix_audit_logs_tenant_created ON audit_logs (organization_id, created_at);

CREATE TABLE categories (
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	organization_id UUID NOT NULL, 
	archived_at TIMESTAMP WITH TIME ZONE, 
	name VARCHAR(200) NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (organization_id, name), 
	UNIQUE (organization_id, id), 
	FOREIGN KEY(organization_id) REFERENCES organizations (id)
);

CREATE INDEX ix_categories_organization_id ON categories (organization_id);

CREATE TABLE company_settings (
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	organization_id UUID NOT NULL, 
	name VARCHAR(200) NOT NULL, 
	address VARCHAR(1000) NOT NULL, 
	gstin VARCHAR(15), 
	upi_id VARCHAR(100), 
	logo_path VARCHAR(500), 
	PRIMARY KEY (id), 
	UNIQUE (organization_id), 
	UNIQUE (organization_id, id), 
	FOREIGN KEY(organization_id) REFERENCES organizations (id)
);

CREATE INDEX ix_company_settings_organization_id ON company_settings (organization_id);

CREATE TABLE notifications (
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	organization_id UUID NOT NULL, 
	message VARCHAR(500) NOT NULL, 
	kind VARCHAR(40) NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (organization_id, id), 
	FOREIGN KEY(organization_id) REFERENCES organizations (id)
);

CREATE INDEX ix_notifications_organization_id ON notifications (organization_id);

CREATE INDEX ix_notifications_tenant_created ON notifications (organization_id, created_at);

CREATE TABLE profiles (
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	name VARCHAR(200) NOT NULL, 
	email VARCHAR(320) NOT NULL, 
	photo_path VARCHAR(500), 
	PRIMARY KEY (id), 
	FOREIGN KEY(id) REFERENCES auth.users (id)
);

CREATE TABLE sales_targets (
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	organization_id UUID NOT NULL, 
	day DATE NOT NULL, 
	amount NUMERIC(20, 2) NOT NULL, 
	PRIMARY KEY (id), 
	CHECK (amount > 0), 
	UNIQUE (organization_id, day), 
	UNIQUE (organization_id, id), 
	FOREIGN KEY(organization_id) REFERENCES organizations (id)
);

CREATE INDEX ix_sales_targets_organization_id ON sales_targets (organization_id);

CREATE TABLE shops (
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	organization_id UUID NOT NULL, 
	archived_at TIMESTAMP WITH TIME ZONE, 
	name VARCHAR(200) NOT NULL, 
	address VARCHAR(1000) NOT NULL, 
	gstin VARCHAR(15), 
	phone VARCHAR(40), 
	PRIMARY KEY (id), 
	UNIQUE (organization_id, id), 
	FOREIGN KEY(organization_id) REFERENCES organizations (id)
);

CREATE INDEX ix_shops_organization_id ON shops (organization_id);

CREATE TABLE tax_rates (
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	organization_id UUID NOT NULL, 
	archived_at TIMESTAMP WITH TIME ZONE, 
	name VARCHAR(200) NOT NULL, 
	rate NUMERIC(20, 4) NOT NULL, 
	PRIMARY KEY (id), 
	CHECK (rate BETWEEN 0 AND 100), 
	UNIQUE (organization_id, name), 
	UNIQUE (organization_id, id), 
	FOREIGN KEY(organization_id) REFERENCES organizations (id)
);

CREATE INDEX ix_tax_rates_organization_id ON tax_rates (organization_id);

CREATE TABLE orders (
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	organization_id UUID NOT NULL, 
	shop_id UUID NOT NULL, 
	idempotency_key VARCHAR(128) NOT NULL, 
	request_hash VARCHAR(64) NOT NULL, 
	subtotal NUMERIC(20, 2) NOT NULL, 
	discount NUMERIC(20, 2) NOT NULL, 
	tax NUMERIC(20, 2) NOT NULL, 
	total NUMERIC(20, 2) NOT NULL, 
	estimated_profit NUMERIC(20, 2) NOT NULL, 
	initial_payment NUMERIC(20, 2) NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(organization_id, shop_id) REFERENCES shops (organization_id, id), 
	UNIQUE (organization_id, idempotency_key), 
	UNIQUE (organization_id, id), 
	FOREIGN KEY(organization_id) REFERENCES organizations (id)
);

CREATE INDEX ix_orders_organization_id ON orders (organization_id);

CREATE INDEX ix_orders_tenant_created ON orders (organization_id, created_at);

CREATE TABLE organization_members (
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	organization_id UUID NOT NULL, 
	profile_id UUID NOT NULL, 
	role_id UUID NOT NULL, 
	active BOOLEAN DEFAULT true NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (organization_id, profile_id), 
	UNIQUE (organization_id, id), 
	FOREIGN KEY(organization_id) REFERENCES organizations (id), 
	FOREIGN KEY(profile_id) REFERENCES profiles (id), 
	FOREIGN KEY(role_id) REFERENCES roles (id)
);

CREATE INDEX ix_organization_members_organization_id ON organization_members (organization_id);

CREATE INDEX ix_organization_members_profile_id ON organization_members (profile_id);

CREATE TABLE payments (
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	organization_id UUID NOT NULL, 
	shop_id UUID NOT NULL, 
	idempotency_key VARCHAR(128) NOT NULL, 
	request_hash VARCHAR(64) NOT NULL, 
	method VARCHAR(40) NOT NULL, 
	amount NUMERIC(20, 2) NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(organization_id, shop_id) REFERENCES shops (organization_id, id), 
	UNIQUE (organization_id, idempotency_key), 
	CHECK (amount > 0), 
	UNIQUE (organization_id, id), 
	FOREIGN KEY(organization_id) REFERENCES organizations (id)
);

CREATE INDEX ix_payments_organization_id ON payments (organization_id);

CREATE INDEX ix_payments_tenant_created ON payments (organization_id, created_at);

CREATE TABLE products (
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	organization_id UUID NOT NULL, 
	archived_at TIMESTAMP WITH TIME ZONE, 
	name VARCHAR(200) NOT NULL, 
	sku VARCHAR(80) NOT NULL, 
	hsn VARCHAR(20) NOT NULL, 
	category_id UUID, 
	tax_rate_id UUID NOT NULL, 
	price NUMERIC(20, 2) NOT NULL, 
	cost NUMERIC(20, 2) DEFAULT '0' NOT NULL, 
	stock NUMERIC(20, 3) DEFAULT '0' NOT NULL, 
	low_stock NUMERIC(20, 3) DEFAULT '0' NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(organization_id, category_id) REFERENCES categories (organization_id, id), 
	FOREIGN KEY(organization_id, tax_rate_id) REFERENCES tax_rates (organization_id, id), 
	CHECK (price >= 0 AND cost >= 0 AND stock >= 0 AND low_stock >= 0), 
	UNIQUE (organization_id, sku), 
	UNIQUE (organization_id, id), 
	FOREIGN KEY(organization_id) REFERENCES organizations (id)
);

CREATE INDEX ix_products_organization_id ON products (organization_id);

CREATE TABLE inventory_transactions (
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	organization_id UUID NOT NULL, 
	product_id UUID NOT NULL, 
	order_id UUID, 
	quantity NUMERIC(20, 3) NOT NULL, 
	reason VARCHAR(200) NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(organization_id, product_id) REFERENCES products (organization_id, id), 
	FOREIGN KEY(organization_id, order_id) REFERENCES orders (organization_id, id), 
	CHECK (quantity <> 0), 
	UNIQUE (organization_id, id), 
	FOREIGN KEY(organization_id) REFERENCES organizations (id)
);

CREATE INDEX ix_inventory_transactions_organization_id ON inventory_transactions (organization_id);

CREATE INDEX ix_inventory_transactions_tenant_created ON inventory_transactions (organization_id, created_at);

CREATE TABLE invoices (
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	organization_id UUID NOT NULL, 
	order_id UUID NOT NULL, 
	shop_id UUID NOT NULL, 
	number VARCHAR(80) NOT NULL, 
	shop_snapshot JSONB NOT NULL, 
	company_snapshot JSONB NOT NULL, 
	subtotal NUMERIC(20, 2) NOT NULL, 
	discount NUMERIC(20, 2) NOT NULL, 
	tax NUMERIC(20, 2) NOT NULL, 
	total NUMERIC(20, 2) NOT NULL, 
	received NUMERIC(20, 2) DEFAULT '0' NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(organization_id, order_id) REFERENCES orders (organization_id, id), 
	FOREIGN KEY(organization_id, shop_id) REFERENCES shops (organization_id, id), 
	CHECK (received >= 0 AND received <= total), 
	UNIQUE (organization_id, order_id), 
	UNIQUE (organization_id, number), 
	UNIQUE (organization_id, id), 
	FOREIGN KEY(organization_id) REFERENCES organizations (id)
);

CREATE INDEX ix_invoices_organization_id ON invoices (organization_id);

CREATE INDEX ix_invoices_tenant_created ON invoices (organization_id, created_at);

CREATE TABLE order_items (
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	organization_id UUID NOT NULL, 
	order_id UUID NOT NULL, 
	product_id UUID NOT NULL, 
	name VARCHAR(200) NOT NULL, 
	hsn VARCHAR(20) NOT NULL, 
	quantity NUMERIC(20, 3) NOT NULL, 
	unit_price NUMERIC(20, 2) NOT NULL, 
	discount NUMERIC(20, 2) NOT NULL, 
	tax_rate NUMERIC(20, 4) NOT NULL, 
	tax NUMERIC(20, 2) NOT NULL, 
	total NUMERIC(20, 2) NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(organization_id, order_id) REFERENCES orders (organization_id, id), 
	FOREIGN KEY(organization_id, product_id) REFERENCES products (organization_id, id), 
	UNIQUE (organization_id, id), 
	FOREIGN KEY(organization_id) REFERENCES organizations (id)
);

CREATE INDEX ix_order_items_order_id ON order_items (organization_id, order_id);

CREATE INDEX ix_order_items_organization_id ON order_items (organization_id);

CREATE TABLE product_images (
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	organization_id UUID NOT NULL, 
	product_id UUID NOT NULL, 
	path VARCHAR(500) NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(organization_id, product_id) REFERENCES products (organization_id, id), 
	UNIQUE (organization_id, product_id), 
	UNIQUE (organization_id, id), 
	FOREIGN KEY(organization_id) REFERENCES organizations (id)
);

CREATE INDEX ix_product_images_organization_id ON product_images (organization_id);

CREATE TABLE shop_product_prices (
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	organization_id UUID NOT NULL, 
	archived_at TIMESTAMP WITH TIME ZONE, 
	shop_id UUID NOT NULL, 
	product_id UUID NOT NULL, 
	price NUMERIC(20, 2) NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(organization_id, shop_id) REFERENCES shops (organization_id, id), 
	FOREIGN KEY(organization_id, product_id) REFERENCES products (organization_id, id), 
	CHECK (price >= 0), 
	UNIQUE (organization_id, shop_id, product_id), 
	UNIQUE (organization_id, id), 
	FOREIGN KEY(organization_id) REFERENCES organizations (id)
);

CREATE INDEX ix_shop_product_prices_organization_id ON shop_product_prices (organization_id);

CREATE TABLE invoice_items (
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	organization_id UUID NOT NULL, 
	invoice_id UUID NOT NULL, 
	product_id UUID NOT NULL, 
	name VARCHAR(200) NOT NULL, 
	hsn VARCHAR(20) NOT NULL, 
	quantity NUMERIC(20, 3) NOT NULL, 
	unit_price NUMERIC(20, 2) NOT NULL, 
	discount NUMERIC(20, 2) NOT NULL, 
	tax_rate NUMERIC(20, 4) NOT NULL, 
	tax NUMERIC(20, 2) NOT NULL, 
	total NUMERIC(20, 2) NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(organization_id, invoice_id) REFERENCES invoices (organization_id, id), 
	FOREIGN KEY(organization_id, product_id) REFERENCES products (organization_id, id), 
	UNIQUE (organization_id, id), 
	FOREIGN KEY(organization_id) REFERENCES organizations (id)
);

CREATE INDEX ix_invoice_items_invoice_id ON invoice_items (organization_id, invoice_id);

CREATE INDEX ix_invoice_items_organization_id ON invoice_items (organization_id);

CREATE TABLE payment_allocations (
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	organization_id UUID NOT NULL, 
	payment_id UUID NOT NULL, 
	invoice_id UUID NOT NULL, 
	amount NUMERIC(20, 2) NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(organization_id, payment_id) REFERENCES payments (organization_id, id), 
	FOREIGN KEY(organization_id, invoice_id) REFERENCES invoices (organization_id, id), 
	CHECK (amount > 0), 
	UNIQUE (organization_id, payment_id, invoice_id), 
	UNIQUE (organization_id, id), 
	FOREIGN KEY(organization_id) REFERENCES organizations (id)
);

CREATE INDEX ix_payment_allocations_invoice_id ON payment_allocations (organization_id, invoice_id);

CREATE INDEX ix_payment_allocations_organization_id ON payment_allocations (organization_id);
