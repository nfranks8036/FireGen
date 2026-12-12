package net.noahf.firegen.discord.services;

import net.noahf.firegen.api.Contributor;
import net.noahf.firegen.discord.utilities.Log;
import net.noahf.firegen.discord.utilities.errors.ErrorBolus;
import net.noahf.firegen.discord.utilities.errors.ErrorCode;
import org.jetbrains.annotations.NotNull;

import java.util.function.Consumer;

public record ServiceResponse<T>(
        boolean success,
        T response
) {

    public static <T> ServiceResponse<T> fail(Contributor<?> contributor, T response) {
        Log.error("User " + contributor.getUsername() + " encountered an error: '" + response.toString() + "'");
        return new ServiceResponse<>(false, response);
    }

    public static <T> ServiceResponse<T> fail(T response) {
        return new ServiceResponse<>(false, response);
    }

    public static ServiceResponse<ErrorBolus> fail(Contributor<?> contributor, ErrorCode code, String message) { return fail(contributor, ErrorBolus.of(code, message)); }

    public static ServiceResponse<ErrorBolus> fail(Contributor<?> contributor, ErrorCode code, String message, Throwable throwable) { return fail(contributor, ErrorBolus.of(code, message, throwable)); }

    public static ServiceResponse<Void> failNone() { return new ServiceResponse<>(false, null); }

    public static ServiceResponse<String> success(String response) {
        return new ServiceResponse<>(true, response);
    }

    public static <T> ServiceResponse<T> success(T response) { return new ServiceResponse<>(true, response); }

    public static ServiceResponse<Void> successNone() {
        return new ServiceResponse<>(true, null);
    }

    public static ServiceResponse<?> returnAUnlessBFail(ServiceResponse<?> a, ServiceResponse<?> b) {
        if (!b.success()) return b;
        return a;
    }



    public boolean hasObject() {
        return response != null;
    }

    public boolean isResponseType(Class<?> clazz) {
        if (response == null) {
            return false;
        }
        return response.getClass().isAssignableFrom(clazz);
    }

    public ServiceResponse<?> onSuccess(Runnable runnable) {
        if (this.success()) runnable.run();
        return this;
    }

    public ServiceResponse<T> onSuccess(Consumer<T> consumer) {
        if (this.success()) consumer.accept(this.response());
        return this;
    }

    public ServiceResponse<?> onFailure(Runnable runnable) {
        if (!this.success()) runnable.run();
        return this;
    }

    @Override
    public @NotNull String toString() {
        return "ServiceResponse{" +
                "success=" + success +
                ", response=" + response +
                ", type=" + (response != null ? response.getClass().getCanonicalName() : "null") +
                '}';
    }
}
