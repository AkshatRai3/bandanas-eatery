import { initializeApp } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js";
    import { getAuth, signInAnonymously, signInWithCustomToken } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js";
    import { getFirestore, collection, onSnapshot, addDoc, updateDoc, deleteDoc, doc, setDoc, getDoc } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js";

    /**
     * ============================================================
     * BANDANA'S EATERY CONFIGURATION
     * ============================================================
     */
    const OWNER_WHATSAPP = "916394050442";
    const OWNER_PIN = "9976"; // Change this to your preferred secret PIN
    const BUSINESS_NAME = "Bandana's Eatery";

    const STARTER_SNACKS = [
      {
        name: "Masala Mathri",
        category: "Savory / Namkeen",
        description: "Crispy, flaky savory biscuits spiced with ajwain and freshly crushed black pepper. Perfect with evening chai.",
        emoji: "🍘",
        bg: "from-amber-100 to-orange-100",
        imageUrl: "",
        prices: { "250g": 120, "500g": 230, "1kg": 440 },
        inStock: true
      },
      {
        name: "Pure Ghee Besan Ladoo",
        category: "Sweets / Mithai",
        description: "Rich gram flour ladoos slow-roasted in pure desi ghee with aromatic cardamom and roasted dry fruits.",
        emoji: "🟡",
        bg: "from-yellow-100 to-amber-200",
        imageUrl: "",
        prices: { "250g": 190, "500g": 360, "1kg": 700 },
        inStock: true
      },
      {
        name: "Crispy Namak Para",
        category: "Savory / Namkeen",
        description: "Golden, crunchy diamond-cut savory bites seasoned with rock salt and cumin.",
        emoji: "🥨",
        bg: "from-orange-100 to-red-100",
        imageUrl: "",
        prices: { "250g": 100, "500g": 190, "1kg": 360 },
        inStock: true
      },
      {
        name: "Roasted Masala Makhana",
        category: "Seasonal Specials",
        description: "Light, crunchy fox nuts roasted in desi ghee with mild tangy homemade chaat masala.",
        emoji: "🍿",
        bg: "from-emerald-50 to-amber-100",
        imageUrl: "",
        prices: { "100g": 110, "250g": 250, "500g": 480 },
        inStock: true
      }
    ];

    // App State
    let products = [];
    let customers = [];
    let selectedCategory = "All";
    let searchQuery = "";
    let selectedWeights = {}; // { [productId]: packLabel }
    let cart = []; // [{ key, id, name, weight, price, qty, emoji }]
    let currentOrderText = "";

    // Firebase references
    let db = null;
    let auth = null;
    let currentUser = null;
    let appId = typeof __app_id !== 'undefined' ? __app_id : 'bandanas-eatery-default';
    let menuColRef = null;
    let customersColRef = null;
    let hasSeeded = false;

    /**
     * Initialize Firebase & Auth FIRST (Rule 3)
     */
    async function initFirebase() {
      try {
        const firebaseConfig = {
          apiKey: "AIzaSyD83_l8ddsOa98aGL5tZCT3aR74VFGtY6Y",
          authDomain: "bandanas-eatery.firebaseapp.com",
          projectId: "bandanas-eatery",
          storageBucket: "bandanas-eatery.firebasestorage.app",
          messagingSenderId: "209521575605",
          appId: "1:209521575605:web:3f5d7575aac94768f4a0fc"
        };
        const app = initializeApp(firebaseConfig);
        db = getFirestore(app);
        auth = getAuth(app);

        if (typeof __initial_auth_token !== 'undefined' && __initial_auth_token) {
          const cred = await signInWithCustomToken(auth, __initial_auth_token);
          currentUser = cred.user;
        } else {
          const cred = await signInAnonymously(auth);
          currentUser = cred.user;
        }

        if (!currentUser) return;

        // Public shared paths (Rule 1)
        menuColRef = collection(db, 'artifacts', appId, 'public', 'data', 'menu_items');
        customersColRef = collection(db, 'artifacts', appId, 'public', 'data', 'customers');
        listenToMenu();
        listenToCustomers();
      } catch (err) {
        console.error("Firebase init failed, using local fallback:", err);
        products = STARTER_SNACKS.map((s, idx) => ({ id: `local-${idx}`, ...s }));
        document.getElementById("syncStatusDot").className = "w-2 h-2 rounded-full bg-amber-500";
        renderAll();
      }
    }

    /**
     * Real-time Firestore listener (Rule 2: no complex queries)
     */
    function listenToMenu() {
      onSnapshot(
        menuColRef,
        async (snapshot) => {
          document.getElementById("syncStatusDot").className = "w-2 h-2 rounded-full bg-emerald-500";

          if (snapshot.empty && !hasSeeded) {
            hasSeeded = true;
            try {
              for (const item of STARTER_SNACKS) {
                await addDoc(menuColRef, item);
              }
            } catch (seedErr) {
              console.error("Error seeding starter snacks:", seedErr);
            }
            return;
          }

          products = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
          // Sort alphabetically in JS memory
          products.sort((a, b) => (a.name || "").localeCompare(b.name || ""));
          renderAll();
          renderOwnerMenuList();
        },
        (error) => {
          console.error("Firestore snapshot error:", error);
          document.getElementById("syncStatusDot").className = "w-2 h-2 rounded-full bg-red-500";
        }
      );
    }

    /**
     * Real-time Firestore listener for Customers CRM (Rule 2: no complex queries)
     */
    function listenToCustomers() {
      if (!customersColRef) return;
      onSnapshot(
        customersColRef,
        (snapshot) => {
          customers = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
          // Sort oldest lastOrderDate first so overdue reminders appear at the top
          customers.sort((a, b) => new Date(a.lastOrderDate || 0) - new Date(b.lastOrderDate || 0));
          updateCrmSummaryBadges();
          renderCustomersList();
        },
        (error) => {
          console.error("Customers snapshot error:", error);
        }
      );
    }

    function normalizePhone(rawPhone) {
      const digits = (rawPhone || "").replace(/\D/g, "");
      if (digits.length === 10) return "91" + digits;
      return digits;
    }

    function getDaysSince(isoDate) {
      if (!isoDate) return 0;
      const diffMs = Date.now() - new Date(isoDate).getTime();
      return Math.max(0, Math.floor(diffMs / (1000 * 60 * 60 * 24)));
    }

    function formatShortDate(isoDate) {
      if (!isoDate) return "—";
      try {
        return new Date(isoDate).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
      } catch {
        return isoDate;
      }
    }

    async function saveCustomerRecord({ name, phone, address, deliveryType, paymentMethod, lastOrderItems, lastOrderTotal }) {
      const cleanId = normalizePhone(phone);
      if (!cleanId) return false;

      const nowIso = new Date().toISOString();

      try {
        if (db && currentUser && customersColRef) {
          const ref = doc(customersColRef, cleanId);
          const snap = await getDoc(ref);
          const prevCount = snap.exists() ? Number(snap.data().orderCount || 0) : 0;

          await setDoc(ref, {
            name,
            phone,
            address,
            deliveryType,
            paymentMethod,
            lastOrderDate: nowIso,
            lastOrderItems,
            lastOrderTotal,
            orderCount: prevCount + 1
          });
        } else {
          const idx = customers.findIndex(c => c.id === cleanId);
          const prevCount = idx !== -1 ? Number(customers[idx].orderCount || 0) : 0;
          const record = {
            id: cleanId,
            name,
            phone,
            address,
            deliveryType,
            paymentMethod,
            lastOrderDate: nowIso,
            lastOrderItems,
            lastOrderTotal,
            orderCount: prevCount + 1
          };
          if (idx !== -1) customers[idx] = record;
          else customers.push(record);
          updateCrmSummaryBadges();
          renderCustomersList();
        }
        return true;
      } catch (err) {
        console.error("Failed to save customer record:", err);
        return false;
      }
    }

    function renderAll() {
      document.getElementById("loadingState").classList.add("hidden");
      renderCategories();
      renderProducts();
      updateCartUI();
      lucide.createIcons();
    }

    /**
     * Categories
     */
    function getCategories() {
      const cats = new Set(["All"]);
      products.forEach(p => {
        if (p.category) cats.add(p.category);
      });
      return Array.from(cats);
    }

    function renderCategories() {
      const container = document.getElementById("categoryTabs");
      const cats = getCategories();
      if (!cats.includes(selectedCategory)) selectedCategory = "All";

      container.innerHTML = cats.map(cat => {
        const isActive = cat === selectedCategory;
        return `
          <button
            onclick="selectCategory('${cat.replace(/'/g, "\\'")}')"
            class="whitespace-nowrap px-4 py-2 rounded-full text-xs sm:text-sm font-semibold transition border ${
              isActive
                ? "bg-espresso-900 text-white border-espresso-900 shadow-sm"
                : "bg-white text-espresso-800 border-cream-200 hover:border-saffron-500 hover:text-saffron-600"
            }"
          >
            ${cat}
          </button>
        `;
      }).join("");
    }

    window.selectCategory = (cat) => {
      selectedCategory = cat;
      renderCategories();
      renderProducts();
    };

    window.resetFilters = () => {
      selectedCategory = "All";
      searchQuery = "";
      document.getElementById("desktopSearchInput").value = "";
      document.getElementById("mobileSearchInput").value = "";
      renderCategories();
      renderProducts();
    };

    /**
     * Product Grid
     */
    function renderProducts() {
      const grid = document.getElementById("productGrid");
      const emptyState = document.getElementById("emptyState");
      const countLabel = document.getElementById("productCountLabel");

      const q = searchQuery.trim().toLowerCase();
      const filtered = products.filter(p => {
        const matchesCat = selectedCategory === "All" || p.category === selectedCategory;
        const matchesSearch = !q ||
          (p.name || "").toLowerCase().includes(q) ||
          (p.description || "").toLowerCase().includes(q) ||
          (p.category || "").toLowerCase().includes(q);
        return matchesCat && matchesSearch;
      });

      countLabel.textContent = `Showing ${filtered.length} ${filtered.length === 1 ? "snack" : "snacks"}`;

      if (filtered.length === 0) {
        grid.classList.add("hidden");
        emptyState.classList.remove("hidden");
        return;
      }

      emptyState.classList.add("hidden");
      grid.classList.remove("hidden");

      grid.innerHTML = filtered.map(product => {
        const prices = product.prices || { "250g": 120 };
        const weights = Object.keys(prices);
        const weight = weights.includes(selectedWeights[product.id]) ? selectedWeights[product.id] : weights[0];
        selectedWeights[product.id] = weight;

        const price = prices[weight] || 0;
        const cartKey = `${product.id}__${weight}`;
        const existingItem = cart.find(i => i.key === cartKey);
        const inStock = product.inStock !== false;
        const bg = product.bg || "from-amber-100 to-orange-100";

        return `
          <article class="bg-white rounded-3xl border border-cream-200 overflow-hidden shadow-xs hover:shadow-lg transition duration-300 flex flex-col ${inStock ? "" : "opacity-75"}">
            <div class="relative h-44 bg-gradient-to-br ${bg} flex items-center justify-center p-4 overflow-hidden">
              <span class="absolute top-3 left-3 px-2.5 py-1 rounded-full text-[11px] font-bold shadow-xs ${
                inStock ? "bg-white/90 text-emerald-700" : "bg-red-600 text-white"
              }">
                ${inStock ? "Fresh • In Stock" : "Out of Stock"}
              </span>
              <span class="absolute top-3 right-3 px-2 py-0.5 rounded-full bg-espresso-900/10 text-[10px] font-semibold text-espresso-900">
                ${(product.category || "Snack").split(" / ")[0]}
              </span>
              ${product.imageUrl ? `
                <img src="${product.imageUrl}" alt="${product.name}" class="w-full h-full object-cover rounded-2xl" onerror="this.style.display='none'; this.nextElementSibling.style.display='block';" />
                <div class="hidden text-7xl drop-shadow-sm select-none">${product.emoji || "🍘"}</div>
              ` : `
                <div class="text-7xl drop-shadow-sm select-none">${product.emoji || "🍘"}</div>
              `}
            </div>

            <div class="p-4 sm:p-5 flex-1 flex flex-col">
              <h3 class="font-serif font-bold text-lg text-espresso-900 leading-snug">${product.name}</h3>
              <p class="text-xs text-espresso-800/70 mt-1.5 line-clamp-2 flex-1">${product.description || ""}</p>

              <!-- Dynamic Pack Size Selector -->
              <div class="mt-4">
                <div class="text-[11px] font-semibold text-espresso-800/60 uppercase tracking-wider mb-1.5">Pack Size</div>
                <div class="flex flex-wrap gap-1.5 bg-cream-100 p-1 rounded-xl">
                  ${weights.map(w => `
                    <button
                      onclick="setProductWeight('${product.id}', '${w.replace(/'/g, "\\'")}')"
                      class="flex-1 min-w-[60px] py-1.5 px-2 rounded-lg text-xs font-semibold transition ${
                        weight === w
                          ? "bg-white text-espresso-900 shadow-xs"
                          : "text-espresso-800/70 hover:text-espresso-900"
                      }"
                    >
                      ${w}
                    </button>
                  `).join("")}
                </div>
              </div>

              <!-- Price & Action -->
              <div class="mt-4 pt-3 border-t border-cream-200 flex items-center justify-between gap-2">
                <div>
                  <div class="text-[11px] text-espresso-800/60 font-medium">${weight} pack</div>
                  <div class="text-xl font-bold text-espresso-900">₹${price}</div>
                </div>

                ${!inStock ? `
                  <span class="px-3 py-2 rounded-full bg-cream-200 text-espresso-800/70 text-xs font-semibold">Sold Out</span>
                ` : existingItem ? `
                  <div class="flex items-center bg-espresso-900 text-white rounded-full p-1 shadow-sm">
                    <button onclick="updateCartQty('${cartKey}', -1)" class="w-8 h-8 rounded-full hover:bg-white/15 flex items-center justify-center font-bold transition">−</button>
                    <span class="w-7 text-center text-sm font-bold">${existingItem.qty}</span>
                    <button onclick="updateCartQty('${cartKey}', 1)" class="w-8 h-8 rounded-full hover:bg-white/15 flex items-center justify-center font-bold transition">+</button>
                  </div>
                ` : `
                  <button
                    onclick="addToCart('${product.id}')"
                    class="px-4 py-2.5 rounded-full bg-saffron-500 hover:bg-saffron-600 text-white text-xs sm:text-sm font-semibold shadow-sm transition active:scale-95 flex items-center gap-1.5"
                  >
                    <i data-lucide="plus" class="w-4 h-4"></i>
                    Add
                  </button>
                `}
              </div>
            </div>
          </article>
        `;
      }).join("");

      lucide.createIcons();
    }

    window.setProductWeight = (productId, weight) => {
      selectedWeights[productId] = weight;
      renderProducts();
    };

    /**
     * Cart Logic
     */
    window.addToCart = (productId) => {
      const product = products.find(p => p.id === productId);
      if (!product || product.inStock === false) return;

      const prices = product.prices || {};
      const weights = Object.keys(prices);
      const weight = selectedWeights[productId] || weights[0];
      const price = Number(prices[weight] || 0);
      const key = `${product.id}__${weight}`;

      const existing = cart.find(item => item.key === key);
      if (existing) {
        existing.qty += 1;
      } else {
        cart.push({
          key,
          id: product.id,
          name: product.name,
          weight,
          price,
          qty: 1,
          emoji: product.emoji || "🍘"
        });
      }

      updateCartUI();
      renderProducts();
      showToast(`Added ${product.name} (${weight})`);
    };

    window.updateCartQty = (key, delta) => {
      const idx = cart.findIndex(item => item.key === key);
      if (idx === -1) return;
      cart[idx].qty += delta;
      if (cart[idx].qty <= 0) cart.splice(idx, 1);
      updateCartUI();
      renderProducts();
    };

    window.removeFromCart = (key) => {
      cart = cart.filter(item => item.key !== key);
      updateCartUI();
      renderProducts();
    };

    function getCartTotals() {
      const totalItems = cart.reduce((sum, item) => sum + item.qty, 0);
      const subtotal = cart.reduce((sum, item) => sum + item.price * item.qty, 0);
      return { totalItems, subtotal };
    }

    window.updateDeliveryNote = () => {
      const selected = document.querySelector('input[name="deliveryOption"]:checked')?.value || "";
      const noteEl = document.getElementById("summaryDeliveryNote");
      if (selected.startsWith("Same City")) {
        noteEl.textContent = "FREE (Same City)";
        noteEl.className = "font-medium text-emerald-700";
      } else if (selected.startsWith("Other City")) {
        noteEl.textContent = "Confirm transport on WhatsApp";
        noteEl.className = "font-medium text-terracotta-600";
      } else {
        noteEl.textContent = "Self-Pickup (No fee)";
        noteEl.className = "font-medium text-espresso-800";
      }
    };

    function updateCartUI() {
      const { totalItems, subtotal } = getCartTotals();

      document.getElementById("cartBadge").textContent = totalItems;
      document.getElementById("cartDrawerSubtitle").textContent = `${totalItems} ${totalItems === 1 ? "item" : "items"} selected`;

      const mobileBar = document.getElementById("mobileCartBar");
      if (totalItems > 0) {
        mobileBar.classList.remove("hidden");
        document.getElementById("mobileBarCount").textContent = `${totalItems} ${totalItems === 1 ? "item" : "items"}`;
        document.getElementById("mobileBarTotal").textContent = `₹${subtotal}`;
      } else {
        mobileBar.classList.add("hidden");
      }

      const emptyEl = document.getElementById("cartEmptyState");
      const itemsEl = document.getElementById("cartItemsContainer");
      const summaryEl = document.getElementById("billSummary");
      const formEl = document.getElementById("checkoutForm");
      const footerEl = document.getElementById("cartDrawerFooter");

      if (cart.length === 0) {
        emptyEl.classList.remove("hidden");
        itemsEl.classList.add("hidden");
        summaryEl.classList.add("hidden");
        formEl.classList.add("hidden");
        footerEl.classList.add("hidden");
        return;
      }

      emptyEl.classList.add("hidden");
      itemsEl.classList.remove("hidden");
      summaryEl.classList.remove("hidden");
      formEl.classList.remove("hidden");
      footerEl.classList.remove("hidden");

      itemsEl.innerHTML = cart.map(item => `
        <div class="flex items-center gap-3 bg-white p-3 rounded-2xl border border-cream-200 shadow-xs">
          <div class="w-12 h-12 rounded-xl bg-cream-100 flex items-center justify-center text-2xl shrink-0">
            ${item.emoji}
          </div>
          <div class="flex-1 min-w-0">
            <h4 class="font-semibold text-sm text-espresso-900 truncate">${item.name}</h4>
            <p class="text-xs text-espresso-800/60">${item.weight} • ₹${item.price} each</p>
            <div class="mt-2 flex items-center justify-between">
              <div class="flex items-center border border-cream-200 rounded-full bg-cream-50">
                <button onclick="updateCartQty('${item.key}', -1)" class="w-7 h-7 flex items-center justify-center font-bold hover:bg-cream-200 rounded-l-full">−</button>
                <span class="w-7 text-center text-xs font-bold">${item.qty}</span>
                <button onclick="updateCartQty('${item.key}', 1)" class="w-7 h-7 flex items-center justify-center font-bold hover:bg-cream-200 rounded-r-full">+</button>
              </div>
              <span class="font-bold text-sm text-espresso-900">₹${item.price * item.qty}</span>
            </div>
          </div>
          <button onclick="removeFromCart('${item.key}')" class="p-1.5 text-espresso-800/40 hover:text-red-500 transition self-start" title="Remove">
            <i data-lucide="trash-2" class="w-4 h-4"></i>
          </button>
        </div>
      `).join("");

      document.getElementById("summarySubtotal").textContent = `₹${subtotal}`;
      updateDeliveryNote();
      lucide.createIcons();
    }

    /**
     * Order Preview & Dynamic WhatsApp Redirect
     */
    window.openOrderPreview = () => {
      const name = document.getElementById("custName").value.trim();
      const phone = document.getElementById("custPhone").value.trim();
      const address = document.getElementById("custAddress").value.trim();
      const errorBox = document.getElementById("formError");

      if (!name || !phone || !address) {
        errorBox.textContent = "Please fill in your Name, Phone Number, and City/Address.";
        errorBox.classList.remove("hidden");
        return;
      }
      errorBox.classList.add("hidden");

      const deliveryOption = document.querySelector('input[name="deliveryOption"]:checked')?.value || "Same City Delivery — FREE";
      const paymentOption = document.querySelector('input[name="paymentOption"]:checked')?.value || "Cash on Delivery (COD)";
      const { subtotal } = getCartTotals();

      let text = `*New Order — ${BUSINESS_NAME}* 🛍️\n`;
      text += `--------------------------------\n`;
      text += `*Customer Details:*\n`;
      text += `Name: ${name}\n`;
      text += `Phone: ${phone}\n`;
      text += `City/Address: ${address}\n`;
      text += `Delivery: ${deliveryOption}\n`;
      text += `Payment: ${paymentOption}\n`;
      text += `--------------------------------\n`;
      text += `*Order Items:*\n`;
      cart.forEach((item, idx) => {
        text += `${idx + 1}. ${item.name} (${item.weight}) x ${item.qty} = ₹${item.price * item.qty}\n`;
      });
      text += `--------------------------------\n`;
      text += `*Subtotal: ₹${subtotal}*\n`;
      if (deliveryOption.startsWith("Other City")) {
        text += `_Note: Transportation charges to be confirmed on WhatsApp._\n`;
      }
      text += `Please confirm my order. Thank you!`;

      currentOrderText = text;
      document.getElementById("orderPreviewText").textContent = text;
      document.getElementById("orderPreviewModal").classList.remove("hidden");
    };

    window.closeOrderPreview = () => {
      document.getElementById("orderPreviewModal").classList.add("hidden");
    };

    window.placeOrderOnWhatsApp = async () => {
      if (!currentOrderText) return;

      const name = document.getElementById("custName").value.trim();
      const phone = document.getElementById("custPhone").value.trim();
      const address = document.getElementById("custAddress").value.trim();
      const deliveryType = document.querySelector('input[name="deliveryOption"]:checked')?.value || "Same City Delivery — FREE";
      const paymentMethod = document.querySelector('input[name="paymentOption"]:checked')?.value || "Cash on Delivery (COD)";
      const { subtotal } = getCartTotals();
      const lastOrderItems = cart.map(item => `${item.name} (${item.weight}) x${item.qty}`).join(", ");
      const whatsappUrl = `https://wa.me/${OWNER_WHATSAPP}?text=${encodeURIComponent(currentOrderText)}`;

      const whatsappWindow = window.open(whatsappUrl, "_blank");
      if (!whatsappWindow) {
        window.location.assign(whatsappUrl);
        return;
      }

      const savedToCrm = await saveCustomerRecord({
        name,
        phone,
        address,
        deliveryType,
        paymentMethod,
        lastOrderItems,
        lastOrderTotal: subtotal
      });

      showToast(savedToCrm
        ? "Order opened in WhatsApp & saved to CRM!"
        : "WhatsApp opened, but the CRM save failed.");
    };

    window.copyOrderMessage = () => {
      const textarea = document.createElement("textarea");
      textarea.value = currentOrderText;
      document.body.appendChild(textarea);
      textarea.select();
      try {
        document.execCommand("copy");
        showToast("Order message copied!");
      } catch (e) {
        showToast("Could not copy automatically.");
      }
      document.body.removeChild(textarea);
    };

    /**
     * Drawer Controls
     */
    window.openCartDrawer = () => {
      document.getElementById("cartDrawerOverlay").classList.remove("hidden");
      document.body.style.overflow = "hidden";
      updateCartUI();
    };
    window.closeCartDrawer = () => {
      document.getElementById("cartDrawerOverlay").classList.add("hidden");
      document.body.style.overflow = "";
    };

    /**
     * Owner Portal & PIN
     */
    window.openPinModal = () => {
      document.getElementById("ownerPinInput").value = "";
      document.getElementById("pinError").classList.add("hidden");
      document.getElementById("pinModal").classList.remove("hidden");
      setTimeout(() => document.getElementById("ownerPinInput").focus(), 100);
    };
    window.closePinModal = () => {
      document.getElementById("pinModal").classList.add("hidden");
    };

    window.verifyPin = (e) => {
      e.preventDefault();
      const entered = document.getElementById("ownerPinInput").value.trim();
      if (entered === OWNER_PIN) {
        closePinModal();
        openOwnerManager();
      } else {
        document.getElementById("pinError").classList.remove("hidden");
      }
    };

    window.openOwnerManager = () => {
      document.getElementById("ownerManagerModal").classList.remove("hidden");
      renderOwnerMenuList();
      updateCrmSummaryBadges();
      renderCustomersList();
      lucide.createIcons();
    };
    window.closeOwnerManager = () => {
      document.getElementById("ownerManagerModal").classList.add("hidden");
    };

    window.switchOwnerTab = (tab) => {
      const menuTab = document.getElementById("ownerTabMenu");
      const custTab = document.getElementById("ownerTabCustomers");
      const menuBtn = document.getElementById("tabBtnMenu");
      const custBtn = document.getElementById("tabBtnCustomers");

      if (tab === "menu") {
        menuTab.classList.remove("hidden");
        custTab.classList.add("hidden");
        menuBtn.className = "px-4 py-2.5 text-xs sm:text-sm font-semibold border-b-2 border-saffron-500 text-espresso-900 flex items-center gap-2 whitespace-nowrap transition";
        custBtn.className = "px-4 py-2.5 text-xs sm:text-sm font-semibold border-b-2 border-transparent text-espresso-800/70 hover:text-espresso-900 flex items-center gap-2 whitespace-nowrap transition";
      } else {
        menuTab.classList.add("hidden");
        custTab.classList.remove("hidden");
        custBtn.className = "px-4 py-2.5 text-xs sm:text-sm font-semibold border-b-2 border-saffron-500 text-espresso-900 flex items-center gap-2 whitespace-nowrap transition";
        menuBtn.className = "px-4 py-2.5 text-xs sm:text-sm font-semibold border-b-2 border-transparent text-espresso-800/70 hover:text-espresso-900 flex items-center gap-2 whitespace-nowrap transition";
        renderCustomersList();
      }
      lucide.createIcons();
    };

    /**
     * CRM & Reminders Rendering
     */
    function updateCrmSummaryBadges() {
      const total = customers.length;
      const due30 = customers.filter(c => getDaysSince(c.lastOrderDate) >= 30).length;
      const due45 = customers.filter(c => getDaysSince(c.lastOrderDate) >= 45).length;

      const totalEl = document.getElementById("crmTotalCount");
      const due30El = document.getElementById("crmDue30Count");
      const due45El = document.getElementById("crmDue45Count");
      const tabBadge = document.getElementById("ownerTabDueBadge");

      if (totalEl) totalEl.textContent = total;
      if (due30El) due30El.textContent = due30;
      if (due45El) due45El.textContent = due45;
      if (tabBadge) {
        if (due30 > 0) {
          tabBadge.textContent = due30;
          tabBadge.classList.remove("hidden");
        } else {
          tabBadge.classList.add("hidden");
        }
      }
    }

    function buildReminderMessage(customer, days, discount) {
      return `Namaste ${customer.name || "Friend"}! We miss you at ${BUSINESS_NAME}. It's been ${days} days since your last order. Enjoy ${discount} OFF on your next order of fresh homemade snacks! Reply here on WhatsApp or visit our menu to order.`;
    }

    window.sendWhatsAppReminder = (id) => {
      const customer = customers.find(c => c.id === id);
      if (!customer) return;
      const discount = document.getElementById("crmDiscount")?.value || "10%";
      const days = getDaysSince(customer.lastOrderDate);
      const msg = buildReminderMessage(customer, days, discount);
      const phone = normalizePhone(customer.phone);
      window.open('https://wa.me/' + phone + '?text=' + encodeURIComponent(msg), '_blank');
    };

    window.copyReminderMessage = (id) => {
      const customer = customers.find(c => c.id === id);
      if (!customer) return;
      const discount = document.getElementById("crmDiscount")?.value || "10%";
      const days = getDaysSince(customer.lastOrderDate);
      const msg = buildReminderMessage(customer, days, discount);

      const textarea = document.createElement("textarea");
      textarea.value = msg;
      document.body.appendChild(textarea);
      textarea.select();
      try {
        document.execCommand("copy");
        showToast("Reminder message copied!");
      } catch {
        showToast("Could not copy automatically.");
      }
      document.body.removeChild(textarea);
    };

    window.renderCustomersList = () => {
      const container = document.getElementById("crmCustomersList");
      if (!container) return;

      const q = (document.getElementById("crmSearchInput")?.value || "").trim().toLowerCase();
      const threshold = Number(document.getElementById("crmThreshold")?.value || 30);
      const discount = document.getElementById("crmDiscount")?.value || "10%";
      const filterMode = document.getElementById("crmFilter")?.value || "all";

      const filtered = customers.filter(c => {
        const days = getDaysSince(c.lastOrderDate);
        const matchesSearch = !q ||
          (c.name || "").toLowerCase().includes(q) ||
          (c.phone || "").toLowerCase().includes(q);
        const matchesFilter = filterMode === "all" || days >= threshold;
        return matchesSearch && matchesFilter;
      });

      if (filtered.length === 0) {
        container.innerHTML = `
          <div class="bg-white rounded-2xl border border-cream-200 p-8 text-center">
            <div class="text-4xl mb-2">👥</div>
            <h4 class="font-serif font-bold text-lg text-espresso-900">No customers found</h4>
            <p class="text-xs text-espresso-800/70 mt-1">
              ${customers.length === 0
                ? "When customers place orders on WhatsApp, their details will automatically appear here."
                : "Try changing your search or filter settings."}
            </p>
          </div>
        `;
        return;
      }

      container.innerHTML = filtered.map(c => {
        const days = getDaysSince(c.lastOrderDate);
        let badgeClass = "bg-emerald-100 text-emerald-700";
        let badgeLabel = `${days}d ago`;
        if (days >= 45) {
          badgeClass = "bg-red-100 text-red-700";
          badgeLabel = `${days}d ago • 45+ Due`;
        } else if (days >= 30) {
          badgeClass = "bg-amber-100 text-amber-800";
          badgeLabel = `${days}d ago • 30+ Due`;
        }

        return `
          <div class="bg-white rounded-2xl border border-cream-200 p-4 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div class="space-y-1 min-w-0">
              <div class="flex flex-wrap items-center gap-2">
                <h5 class="font-bold text-sm sm:text-base text-espresso-900">${c.name || "Customer"}</h5>
                <span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${badgeClass}">${badgeLabel}</span>
                <span class="px-2 py-0.5 rounded-full bg-cream-100 text-espresso-800 text-[10px] font-semibold">
                  ${c.orderCount || 1} ${(c.orderCount || 1) === 1 ? "order" : "orders"}
                </span>
              </div>
              <div class="text-xs text-espresso-800/80 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                <span class="font-medium">📞 ${c.phone || "—"}</span>
                <span>Last order: <strong>${formatShortDate(c.lastOrderDate)}</strong></span>
                ${c.lastOrderTotal ? `<span>₹${c.lastOrderTotal}</span>` : ""}
              </div>
              ${c.address ? `<div class="text-[11px] text-espresso-800/65 truncate max-w-xl">📍 ${c.address}</div>` : ""}
              ${c.lastOrderItems ? `<div class="text-[11px] text-espresso-800/60 truncate max-w-xl">🧺 ${c.lastOrderItems}</div>` : ""}
            </div>

            <div class="flex items-center gap-2 shrink-0">
              <button
                onclick="copyReminderMessage('${c.id}')"
                class="px-3 py-2 rounded-xl bg-cream-100 hover:bg-cream-200 text-espresso-900 text-xs font-semibold flex items-center gap-1.5 transition"
                title="Copy Reminder Message"
              >
                <i data-lucide="copy" class="w-3.5 h-3.5"></i>
                <span class="hidden md:inline">Copy</span>
              </button>
              <button
                onclick="sendWhatsAppReminder('${c.id}')"
                class="px-3.5 py-2 rounded-xl bg-whatsapp-500 hover:bg-whatsapp-600 text-white text-xs font-bold shadow-xs flex items-center gap-1.5 transition active:scale-95"
              >
                <i data-lucide="message-circle" class="w-3.5 h-3.5 fill-current"></i>
                <span>Send ${discount} Reminder</span>
              </button>
            </div>
          </div>
        `;
      }).join("");

      lucide.createIcons();
    };

    function parsePackPrices(raw) {
      const result = {};
      raw.split(",").forEach(part => {
        const [label, priceStr] = part.split(":");
        if (label && priceStr) {
          const cleanLabel = label.trim();
          const cleanPrice = Number(priceStr.replace(/[^0-9.]/g, ""));
          if (cleanLabel && !isNaN(cleanPrice) && cleanPrice > 0) {
            result[cleanLabel] = cleanPrice;
          }
        }
      });
      return result;
    }

    function formatPackPrices(pricesObj) {
      if (!pricesObj) return "";
      return Object.entries(pricesObj).map(([k, v]) => `${k}: ${v}`).join(", ");
    }

    window.saveSnack = async (e) => {
      e.preventDefault();
      const editId = document.getElementById("snackId").value;
      const name = document.getElementById("snackName").value.trim();
      const category = document.getElementById("snackCategory").value;
      const description = document.getElementById("snackDesc").value.trim();
      const emoji = document.getElementById("snackEmoji").value.trim() || "🍘";
      const bg = document.getElementById("snackBg").value;
      const imageUrl = document.getElementById("snackImageUrl").value.trim();
      const rawPacks = document.getElementById("snackPacks").value.trim();
      const inStock = document.getElementById("snackInStock").checked;

      const prices = parsePackPrices(rawPacks);
      if (Object.keys(prices).length === 0) {
        showToast("Use format: 250g: 120, 500g: 230");
        return;
      }

      const payload = { name, category, description, emoji, bg, imageUrl, prices, inStock };

      const btn = document.getElementById("saveSnackBtn");
      btn.disabled = true;
      btn.textContent = "Saving...";

      try {
        if (db && currentUser && menuColRef) {
          if (editId && !editId.startsWith("local-")) {
            await updateDoc(doc(menuColRef, editId), payload);
            showToast(`Updated "${name}"`);
          } else {
            await addDoc(menuColRef, payload);
            showToast(`Added "${name}" to menu`);
          }
        } else {
          if (editId) {
            const idx = products.findIndex(p => p.id === editId);
            if (idx !== -1) products[idx] = { id: editId, ...payload };
          } else {
            products.push({ id: `local-${Date.now()}`, ...payload });
          }
          renderAll();
          renderOwnerMenuList();
          showToast(`Saved "${name}" locally`);
        }
        resetOwnerForm();
      } catch (err) {
        console.error("Save error:", err);
        showToast("Failed to save snack.");
      } finally {
        btn.disabled = false;
        btn.textContent = "Save Snack";
      }
    };

    window.editSnack = (id) => {
      const p = products.find(x => x.id === id);
      if (!p) return;
      document.getElementById("ownerFormTitle").textContent = "Edit Snack";
      document.getElementById("snackId").value = p.id;
      document.getElementById("snackName").value = p.name || "";
      document.getElementById("snackCategory").value = p.category || "Savory / Namkeen";
      document.getElementById("snackDesc").value = p.description || "";
      document.getElementById("snackEmoji").value = p.emoji || "🍘";
      document.getElementById("snackBg").value = p.bg || "from-amber-100 to-orange-100";
      document.getElementById("snackImageUrl").value = p.imageUrl || "";
      document.getElementById("snackPacks").value = formatPackPrices(p.prices);
      document.getElementById("snackInStock").checked = p.inStock !== false;
      document.getElementById("saveSnackBtn").textContent = "Update Snack";
    };

    window.resetOwnerForm = () => {
      document.getElementById("ownerFormTitle").textContent = "Add New Snack";
      document.getElementById("snackId").value = "";
      document.getElementById("snackForm").reset();
      document.getElementById("snackInStock").checked = true;
      document.getElementById("saveSnackBtn").textContent = "Save Snack";
    };

    window.toggleSnackStock = async (id, currentStock) => {
      try {
        if (db && currentUser && menuColRef && !id.startsWith("local-")) {
          await updateDoc(doc(menuColRef, id), { inStock: !currentStock });
        } else {
          const p = products.find(x => x.id === id);
          if (p) p.inStock = !currentStock;
          renderAll();
          renderOwnerMenuList();
        }
        showToast(!currentStock ? "Marked In Stock" : "Marked Out of Stock");
      } catch (err) {
        console.error(err);
        showToast("Could not update stock");
      }
    };

    window.deleteSnack = async (id) => {
      try {
        if (db && currentUser && menuColRef && !id.startsWith("local-")) {
          await deleteDoc(doc(menuColRef, id));
        } else {
          products = products.filter(x => x.id !== id);
          renderAll();
          renderOwnerMenuList();
        }
        showToast("Snack removed from menu");
      } catch (err) {
        console.error(err);
        showToast("Could not delete snack");
      }
    };

    function renderOwnerMenuList() {
      const container = document.getElementById("ownerMenuList");
      document.getElementById("ownerMenuCount").textContent = `${products.length} items`;

      if (products.length === 0) {
        container.innerHTML = `<div class="bg-white rounded-2xl border border-cream-200 p-6 text-center text-sm text-espresso-800/70">No snacks yet. Add your first snack using the form!</div>`;
        return;
      }

      container.innerHTML = products.map(p => {
        const inStock = p.inStock !== false;
        return `
          <div class="bg-white rounded-2xl border border-cream-200 p-3.5 flex items-center justify-between gap-3 shadow-xs">
            <div class="flex items-center gap-3 min-w-0">
              <div class="w-11 h-11 rounded-xl bg-gradient-to-br ${p.bg || "from-amber-100 to-orange-100"} flex items-center justify-center text-2xl shrink-0">
                ${p.emoji || "🍘"}
              </div>
              <div class="min-w-0">
                <div class="font-bold text-sm text-espresso-900 truncate">${p.name}</div>
                <div class="text-[11px] text-espresso-800/60 truncate">${p.category} • ${formatPackPrices(p.prices)}</div>
              </div>
            </div>

            <div class="flex items-center gap-1.5 shrink-0">
              <button
                onclick="toggleSnackStock('${p.id}', ${inStock})"
                class="px-2.5 py-1 rounded-full text-[11px] font-bold transition ${
                  inStock ? "bg-emerald-100 text-emerald-700 hover:bg-emerald-200" : "bg-red-100 text-red-700 hover:bg-red-200"
                }"
              >
                ${inStock ? "In Stock" : "Out"}
              </button>
              <button onclick="editSnack('${p.id}')" class="p-1.5 rounded-lg hover:bg-cream-100 text-espresso-800" title="Edit">
                <i data-lucide="pencil" class="w-4 h-4"></i>
              </button>
              <button onclick="deleteSnack('${p.id}')" class="p-1.5 rounded-lg hover:bg-red-50 text-red-500" title="Delete">
                <i data-lucide="trash-2" class="w-4 h-4"></i>
              </button>
            </div>
          </div>
        `;
      }).join("");

      lucide.createIcons();
    }

    /**
     * Toast Helper
     */
    let toastTimer;
    function showToast(msg) {
      const t = document.getElementById("toast");
      document.getElementById("toastText").textContent = msg;
      t.classList.remove("hidden");
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => t.classList.add("hidden"), 2200);
    }

    function dispatchMarkupAction(eventName, event) {
      const target = event.target;
      if (!(target instanceof Element)) return;

      const element = target.closest(`[data-${eventName}]`);
      if (!element) return;
      if (eventName === "click") {
        const stopPropagation = target.closest("[data-stop-propagation]");
        if (stopPropagation && !stopPropagation.contains(element)) return;
      }

      const actionName = element.dataset[eventName];
      const action = window[actionName];
      if (typeof action !== "function") {
        throw new Error(`Missing markup action: ${actionName}`);
      }

      if (eventName === "submit") {
        action(event);
      } else if (element.dataset.clickArg !== undefined) {
        action(element.dataset.clickArg);
      } else {
        action();
      }
    }

    // Boot
    window.addEventListener("DOMContentLoaded", () => {
      ["click", "submit", "input", "change"].forEach((eventName) => {
        document.addEventListener(eventName, (event) => dispatchMarkupAction(eventName, event));
      });

      const syncSearch = (e) => {
        searchQuery = e.target.value;
        document.getElementById("desktopSearchInput").value = searchQuery;
        document.getElementById("mobileSearchInput").value = searchQuery;
        renderProducts();
      };
      document.getElementById("desktopSearchInput").addEventListener("input", syncSearch);
      document.getElementById("mobileSearchInput").addEventListener("input", syncSearch);

      initFirebase();
    });
